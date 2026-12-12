# Macro events and economic calendar

**Outside system** · Scheduled releases, their first values and every later revision.

The macro source provides scheduled economic releases (inflation, employment, output, central bank rate decisions), the calendar of when they come out, and optional consensus forecasts. Macro data is revised after its first release, sometimes heavily, and free history sources default to the latest revised values. The adapter stores every vintage as a revision, so a query as of T returns the value as it stood at T, not as later revised. FX and futures depend on this node more than equities do, and FX needs non-US agencies too.

[← System design overview](../architecture.md)

## Responsibilities

- Ingest official release calendars, convert local scheduled times to UTC with the IANA time zone database, and record every schedule change as a revision.
- Arm a poller for each scheduled release. It starts at `scheduled_at`, polls official sources every `release_poll_interval_s` within each agency's published access limits, and raises an overdue alarm after `release_overdue_s`.
- Store each release value with its `vintage_date` and `release_kind` (first, revision, benchmark).
- Store consensus forecasts as their own observations (`macro.consensus`), each with its own `known_at`, separate from the release value.
- Backfill history from vintage sources only, with `known_at` from the actual historical release time.
- Compute derived values (period-on-period change, surprise against consensus) from a single vintage and the consensus known before the release, because mixing vintages produces changes that never existed.
- Ingest central bank statements as untrusted text, and take policy rate decisions from structured official data only.
- Add non-US agencies and time zones when FX or futures come into scope.
- normalize() maps agency and vendor values into the store's declared payload string types: enums (quality flags), codes (^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$) such as `release_code` and `series_id` from adapter config, period, and tz checked against the IANA time zone database, or typed formats (ISO 3166 alpha-2, `LocalDateTime`). A value that does not fit is a schema reject, which the store quarantines; display names stay in adapter config.

## Inputs

| From | What |
|---|---|
| official statistical agencies and central banks (outside the harness) | Release schedules, release data via API or files, and statements. |
| vintage archives (outside the harness) | Real-time datasets with a vintage (`realtime_start`) date for each value, plus archived release calendars, for backfill. |
| calendar vendor (outside the harness, optional) | A consolidated calendar, consensus forecasts, and a fallback copy of release values. |

## Outputs

| To | What |
|---|---|
| [Point-in-time data store](store.md) (macro-store) | Observations of kinds `macro.calendar`, `macro.release` and `macro.consensus` (trust structured) and `macro.statement` (trust `untrusted_text`). |
| [Point-in-time data store](store.md) (macro-store) | Poller liveness and overdue alarms, from which the store derives `SourceHealth` for macro. |

## Carried over from Ushko

- Pre-armed deadline: each scheduled release arms an overdue check, like Ushko's safety-net deadline wakeup, so a missing release raises an alarm instead of passing in silence.
- Poll with a stored baseline and catch up after downtime, for release pages and calendars.

## Design decisions

1. Backfill from vintage data only. A series without vintages is marked `revised_only`, and replay reports flag any use of it.

   *Why:* Current-vintage values were not known at the original release, and a revision can flip the sign of a change.

2. Backfill `known_at` = the actual release datetime from archived release calendars, converted to UTC, plus `backfill_known_at_lag_s`. If only a vintage date is available, use the end of that local day. If the scheduled date and the vintage date disagree, use the later one.

   *Why:* Using the originally scheduled time leaks data when a release was delayed (for example during a government shutdown), and the vintage date alone has no time of day.

3. A later vintage is a revision of (`series_id`, period) with supersedes set, and `release_kind` marks it first, revision or benchmark.

   *Why:* Conditions can select first releases with a where predicate, and a benchmark revision that rewrites many periods does not look like news.

4. Consensus is a separate observation kind, not a field on the release.

   *Why:* The consensus was known before the release and the actual value after it. Putting both in one row gives the consensus the wrong `known_at` and lets a surprise be computed from a later consensus.

5. We do not race the release. Polling starts at `scheduled_at`, and a delay of minutes is accepted.

   *Why:* Holding periods are hours to weeks, and speed-sensitive reactions are not an LLM's job.

6. Each calendar entry has a stable `release_event_id`. A reschedule is a revision with status delayed or cancelled.

   *Why:* `scheduled_event` subscriptions follow the event, and a delayed release must not fire them at the old time.

7. A subscription selects macro releases with `scheduled_event` { calendar: macro, `series_id`, `offset_s` }. It fires relative to each scheduled release whose `macro.calendar` `series_ids` contains `series_id`, and follows reschedules through calendar revisions keyed by `release_event_id`.

   *Why:* Agents usually watch a series (for example every release of one index), and `release_event_id` revisions already carry delays and cancellations.

8. Policy rate decisions are recorded only from structured official data (for example the target range series). If no structured value exists at announcement time, the value arrives when the structured series updates, and agents meanwhile read the statement as untrusted text.

   *Why:* Central bank decisions are published as prose. Parsing prose, even fixed-format prose, would let code act on untrusted text, and a late structured value is acceptable at this timeframe.

9. `vendor_value_fallback` defaults to false.

   *Why:* The official value normally arrives within minutes, and a fast vendor value can be wrong. Operators can enable it per series, and an official value always supersedes.

10. Record licence flags for each series and vendor. Official US agency data is generally public, but FRED republishes some series under third-party copyright, and consensus forecasts are vendor-licensed.

   *Why:* Storage, display and LLM use of licensed series and forecasts may be restricted.

## Interfaces

### MacroReleasePayload

*record*

```ts
// Observation.payload for kind "macro.release" (extends the contract)
// Code = ^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$; Id = a contract observation_id
{
  series_id: Code                   // ours, stable
  source_series_id: Code            // agency or FRED id
  agency: Code; country: Iso3166Alpha2
  period: Code                      // "2026-11", "2026-Q3"; event_time = period end
  frequency: d|w|m|q|a
  value: Dec; units: Code           // e.g. "index", "pct_change", "thousands"
  seasonal_adjustment: sa|nsa|saar
  vintage_date: date
  release_kind: first|revision|benchmark
  release_event_id: Code            // links to macro.calendar
  value_source: official|vendor
  derived: boolean; derived_from?: Id[]
  revised_only: boolean             // history without vintages; flagged in replay
  quality: ok|suspect; quality_flags: (units_mismatch|sa_mismatch|period_gap)[]
}
```

### MacroConsensusPayload

*record*

```ts
// Observation.payload for kind "macro.consensus" (extends the contract)
// Code = ^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$
{
  release_event_id: Code; series_id: Code; period: Code
  consensus: Dec; units: Code
  n_forecasts?: number; high?: Dec; low?: Dec
  vendor: Code; vendor_as_of: Ts     // event_time = vendor_as_of
  point_in_time: boolean             // false = our own snapshot
}
// surprise = release.value - latest consensus with known_at < release known_at
```

### MacroCalendarPayload

*record*

```ts
// Observation.payload for kind "macro.calendar" (extends the contract)
// Code = ^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$
// LocalDateTime = ISO-8601 local date-time without offset; the release time zone is in tz
{
  release_event_id: Code            // stable; reschedules are revisions
  agency: Code; country: Iso3166Alpha2
  release_code: Code                // from macro_adapter series config; display names stay in adapter config
  series_ids: Code[]
  scheduled_local: LocalDateTime    // e.g. "2026-12-10T08:30"
  tz: Code  // release time zone, an IANA zone name checked against the tz database, e.g. "America/New_York"
  scheduled_at: Ts                  // UTC; event_time = scheduled_at
  status: scheduled|confirmed|delayed|cancelled|released
  source: official|vendor           // official wins on conflict
}
```

### MacroAdapterConfig

*config*

```yaml
macro_adapter:                       # example defaults, configurable
  series:
    - { series_id, agency, source_series_id, release_code, release_display_name,
        vintage_source: alfred|rtdsm|none }
  calendar_sources: [official, vendor]
  calendar_poll_interval_h: 6
  release_poll_interval_s: 10        # from scheduled_at; within agency access limits (verify)
  release_poll_window_s: 1800
  release_overdue_s: 900
  time_unknown_policy: end_of_local_day
  vendor_value_fallback: false       # per-series override; official always supersedes
```

## Failure modes

| What breaks | How we notice | What happens |
|---|---|---|
| The agency site is slow or down at release time. | Polls fail, or no new value has arrived by `scheduled_at` + `release_overdue_s`. | Keep polling until `release_poll_window_s` ends, use the vendor value only where fallback is enabled, mark `SourceHealth` stale and alert. If the official value later differs, it becomes a revision that supersedes the vendor's. |
| A release is delayed or cancelled, for example by a government shutdown. | The agency schedule is revised, or the release is overdue with no schedule change. | Write a calendar revision with status delayed or cancelled, which clears the overdue alarm. Ushko must not fire `scheduled_event` subscriptions at the old time. |
| Look-ahead leaks in through revised history or through delayed historical releases. | The backfill job checks that each series has vintage data and that each backfilled `known_at` is no earlier than its vintage date. A test confirms that an as-of query before a revision returns the earlier vintage. | Refuse to backfill a series without vintages unless it is marked `revised_only`, which replay reports flag. |
| A scheduled time is wrong because of a time zone or DST error. | After conversion, `scheduled_at` disagrees with the agency's published local time, or a test around a DST transition fails. | Store the local time with its tz alongside the UTC time, and reject calendar rows that have no time zone. |
| A value has the wrong period or units (SA where NSA was expected, an index level instead of a percent change). | Units, `seasonal_adjustment` and period are checked against the series metadata, and the period must be the next one expected. | Mark the value quality suspect and alert, and never compute derived values from suspect rows. |
| The same value arrives from both the official source and the vendor. | Both carry the same (`series_id`, period, `vintage_date`). | Keep one observation, with `known_at` from the earliest receipt (assigned by the store's sequencer at insert). If the values differ, the official value becomes a revision that supersedes the vendor's. |

## Build order

1. Official calendar ingest for a short list of US releases, with UTC conversion, stable event ids and revision handling.
2. Vintage backfill for the same series, with `known_at` from archived release times and as-of tests proving the earlier vintage is returned.
3. A poller for each release, armed from the calendar, with the overdue alarm and `SourceHealth`.
4. Derived changes from one vintage, and the optional consensus surprise from `macro.consensus`.
5. Non-US agencies, when FX or futures come into scope.

## Candidates to evaluate

- **FRED and ALFRED (St. Louis Fed)**: ALFRED keeps vintages via `realtime_start`. Verify vintage coverage for each series, whether vintage dates match release dates, and the terms for series that FRED republishes from other copyright holders.
- **BLS, BEA and Census APIs and release schedules**: The official first-release source. Verify the API delay after the scheduled time, access limits and the schedule formats.
- **Federal Reserve Board and US Treasury data**: FOMC calendar, policy rate series and yields. Verify the machine-readable formats and how soon after an announcement the structured series update.
- **Philadelphia Fed Real-Time Data Set for Macroeconomists**: Vintage history for backfill. Verify series coverage and how vintage dates map to release times.
- **Economic calendar vendor (e.g. Trading Economics or Econoday)**: Consensus forecasts and a global calendar. Verify that consensus history is point-in-time, that release times are accurate, and the licence terms.
- **ECB Data Portal, Eurostat and ONS**: Needed once FX is in scope. Verify release calendars, vintage availability and time zones.

## Open questions

- Which series and countries are in the v1 set?
- Is a licensed consensus feed needed, or are surprises out of scope for v1?
- Should a first release fire conditions directly (`observation_kind` `macro.release` where `release_kind` = first), or only through `scheduled_event` offsets?
