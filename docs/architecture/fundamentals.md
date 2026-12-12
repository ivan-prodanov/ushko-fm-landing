# Fundamentals

**Outside system** · Reported financials, estimates and earnings dates, as first known.

The fundamentals source provides reported financial statement facts, consensus estimates and the earnings calendar. This is where look-ahead bias hides most often, because vendor databases show restated values on their original dates. Every fact is stamped with when we could first have known it, tied to the filing that first reported it, and a restatement becomes a revision, so a query as of T sees what had been reported by T. Fundamentals apply to equities only, and the node is unused for other asset classes.

[← System design overview](../architecture.md)

## Responsibilities

- Live: when a 10-Q, 10-K or amendment header arrives, parse the XBRL in that filing's own package (inline XBRL) directly. Use the SEC XBRL APIs for backfill and a nightly reconcile, not as the live path.
- Map filer tags to a versioned set of canonical concepts (revenue, net income, diluted EPS, shares outstanding, operating cash flow and so on), keeping the original tag, dimensions, and the reported unit and currency.
- Fan facts out per instrument of the issuer. Class-specific facts, such as shares outstanding by class, go only to the matching instrument.
- Record a restatement as a new revision of the same `fact_key`, and never overwrite a value.
- Compute derived values ourselves. Q4 = FY minus Q1-Q3 and trailing sums apply only to additive duration concepts, never to EPS, per-share values or point-in-time balances. Ratios that use prices are computed at query time.
- Ingest the earnings calendar with status (projected, confirmed, reported, cancelled) and record each date change as a revision.
- If an estimates vendor is chosen, snapshot consensus daily and record `coverage_start` so replay stays honest.
- Backfill as-filed history, including delisted and merged companies.
- normalize() maps XBRL and vendor values into the store's declared payload string types: enums (canonical concepts, estimate metrics, quality flags), codes (^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$) or XBRL QName codes. A value that does not fit is a schema reject, which the store quarantines.

## Inputs

| From | What |
|---|---|
| [Point-in-time data store](store.md) | Filing header observations (new 10-Q, 10-K and amendments) that trigger fact ingest, plus the Instrument master. Both are read inside the store's ingest layer, so no new edge is needed. |
| SEC EDGAR filing packages and XBRL APIs (outside the harness) | Inline XBRL instances for live ingest; as-filed facts with accession, form, fiscal period and filed date for backfill and reconcile. |
| fundamentals or estimates vendor (outside the harness) | Consensus estimates, plus earnings dates with time of day and confirmation status. |

## Outputs

| To | What |
|---|---|
| [Point-in-time data store](store.md) (fundamentals-store) | Observations of kinds `fundamentals.fact`, `fundamentals.estimate` and `calendar.earnings`, all with trust structured. |
| [Point-in-time data store](store.md) (fundamentals-store) | Ingest liveness and the `coverage_start` for each kind, from which the store derives `SourceHealth` for fundamentals. |

## Carried over from Ushko

- Poll with a stored baseline and catch up after downtime, for the SEC APIs and the calendar vendor.

## Design decisions

1. Live: `known_at` is our receipt time of the parsed facts (assigned by the store's sequencer at insert), which is at or after the filing header's `known_at`. Backfill: `known_at` = the reporting filing's `accepted_at` + `backfill_known_at_lag_s`. Never the period end and never the vendor's update time.

   *Why:* A quarter's numbers cannot be known until they are filed, often weeks after the period ends. Parsing the filing itself keeps live and backfill timing close, so replay is not much earlier than live could be.

2. A restated value is a new revision of the same `fact_key`, with supersedes set and the `known_at` of the restating filing. An identical value repeated in a later filing adds no revision.

   *Why:* A query as of T must return the value as it had been reported by T.

3. We compute derived values and ratios ourselves from point-in-time facts, using only additive duration concepts for subtraction and summing.

   *Why:* Vendor ratios often use restated inputs or later share counts, and Q4 EPS from FY minus Q1-Q3 is wrong because share counts differ between periods.

4. XBRL facts from 10-Q and 10-K filings are canonical. Numbers in earnings press releases are not parsed into facts.

   *Why:* Release text is untrusted and unstructured. Agents can still read the release (8-K item 2.02, exhibit 99.1) as an untrusted excerpt.

5. A concept mapping change never backdates. Re-mapped values are written as new revisions with `known_at` = now, and replay reports record `mapping_version`.

   *Why:* A revision with a past `known_at` would change what earlier as-of queries return, which breaks the journal's evidence links and makes past replays and live decisions unreproducible.

6. If a vendor cannot show point-in-time estimate history, we take our own daily snapshots, and replay of estimate-based logic starts at `coverage_start`.

   *Why:* Pasting today's consensus onto past dates is look-ahead.

7. Each earnings calendar entry has a stable `event_id`, and a date change is a revision.

   *Why:* `scheduled_event` conditions then follow the event to its new date instead of firing on the old one.

8. SEC XBRL data is public, but vendor fundamentals and estimates are licensed. Each vendor gets licence flags (redistribution, display, `llm_allowed`), and estimates stay out of context packs until the licence allows them.

   *Why:* Estimate licences commonly forbid redistribution and may restrict sending data to third-party AI services.

## Interfaces

### FundamentalFactPayload

*record*

```ts
// Observation.payload for kind "fundamentals.fact" (extends the contract)
// Code = ^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$; QName = ^[A-Za-z][A-Za-z0-9-]*:[A-Za-z_][A-Za-z0-9_.-]*$
// Cik = 10-digit code ^[0-9]{10}$; Id = a contract observation_id
{
  fact_key: Code            // hash(cik, concept, period_start?, period_end, unit, dims)
  cik: Cik
  concept: CanonicalConcept // enum from canonical_concepts of mapping_version, e.g. revenue, eps_diluted
  concept_type: duration_additive|duration_nonadditive|instant   // gates derivations
  source_tag: QName         // filer tag, e.g. "us-gaap:Revenues"
  value: Dec; unit: Code    // "USD", "shares", "USD/shares"; reported currency, not converted
  decimals?: number
  period_start?: date; period_end: date    // event_time = period_end
  fiscal_year: number; fiscal_period: Q1|Q2|Q3|Q4|FY
  dims?: Record<QName, QName>              // XBRL axis -> member; empty = consolidated
  form: Code; accession: Code; accepted_at: Ts
  ingest_path: filing_instance|sec_api|bulk
  is_restatement: boolean                  // revision > 0 from a later filing
  derived: boolean; derived_from?: Id[]    // observation_ids
  mapping_version: Code
  quality: ok|suspect; quality_flags: (magnitude|balance_identity|period_length)[]
}
```

### EarningsCalendarPayload

*record*

```ts
// Observation.payload for kind "calendar.earnings" (extends the contract)
// Code = ^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$
{
  event_id: Code              // stable across reschedules; date changes are revisions
  fiscal_year: number; fiscal_period: Q1|Q2|Q3|Q4|FY
  scheduled_date: date
  time_of_day: bmo|amc|during|unknown
  scheduled_at?: Ts           // empty when time_of_day is unknown
  status: projected|confirmed|reported|cancelled
  vendor: Code
}
// event_time = scheduled_at, else scheduled_date at 00:00 exchange time
// "earnings out" = observation_kind { kinds: [filing.8k], instrument_id, where: [{ path: items,
// op: contains, value: "2.02" }] }, or observation_kind { kinds: [calendar.earnings],
// instrument_id, where: [{ path: status, op: =, value: reported }] }
```

### EstimatePayload

*record*

```ts
// Observation.payload for kind "fundamentals.estimate" (extends the contract)
// Iso4217 = ISO 4217 currency code
{
  metric: eps|revenue         // enum; extend through config, never as a free string
  fiscal_year: number; fiscal_period: Q1|Q2|Q3|Q4|FY
  consensus: Dec; n_estimates: number; high?: Dec; low?: Dec; currency?: Iso4217
  vendor_as_of: Ts            // the vendor's snapshot time
  point_in_time: boolean      // false = our own daily snapshot
  coverage_start: date        // no history before this; replay starts here
}
```

### FundamentalsAdapterConfig

*config*

```yaml
fundamentals_adapter:                # example defaults, configurable
  canonical_concepts: [revenue, net_income, eps_diluted, shares_outstanding,
    operating_cash_flow, total_assets, total_liabilities, stockholders_equity]
  mapping_version: "2026-12-01"
  live_path: filing_instance           # parse the filing's own XBRL
  sec_api_reconcile_at: "03:00 America/New_York"
  xbrl_retry_interval_m: 15
  xbrl_wait_max_h: 24
  magnitude_flag_ratio: 100          # vs the prior comparable period
  balance_tolerance_pct: 0.5         # assets vs liabilities + equity
  calendar_poll_interval_m: 60
  estimates_snapshot_at: "20:00 America/New_York"
  backfill_include_delisted: true
```

## Failure modes

| What breaks | How we notice | What happens |
|---|---|---|
| XBRL facts cannot be parsed from the filing package yet, or the package has none despite `has_xbrl`. | A filing header has `has_xbrl` true but no facts after `xbrl_retry_interval_m`. | Retry until `xbrl_wait_max_h`, then fall back to the SEC APIs and alert. `known_at` is the time the facts actually arrive (assigned by the store's sequencer at insert), and agents can still read the filing text in the meantime. |
| Facts from the filing instance and from the SEC APIs disagree. | The nightly reconcile finds a different value for the same `fact_key` and accession. | Keep the filing-instance value as first known. Record the API value as a revision with `known_at` = our receipt (assigned by the store's sequencer at insert), flag it, and alert. |
| A filer tags a value wrongly (scale off by a factor of 1000, wrong sign, wrong period). | The value differs from the prior comparable period by more than `magnitude_flag_ratio`, the balance identity fails beyond `balance_tolerance_pct`, or the period length does not fit `fiscal_period`. | Store the value with quality suspect and its flags, and exclude it from derived values. A later amendment supersedes it. |
| A vendor rewrites history silently. | Re-pulled history differs from stored values for the same key. | Record each difference as a revision with `known_at` = our receipt (assigned by the store's sequencer at insert), never as an overwrite. Alert if a vendor that claims to be point-in-time changes past values. |
| Survivorship gaps in the backfill. | For a historical period, the store has fewer filers than EDGAR's index lists. | Backfill the missing delisted CIKs from bulk as-filed data before any replay uses that period. |
| An earnings date moves or is cancelled. | A calendar pull returns a different `scheduled_date`, `time_of_day` or status for the `event_id`. | Write a revision. Ushko re-evaluates the `scheduled_event` subscriptions on that event (see the ushko section). |
| A concept mapping change alters values. | `mapping_version` is bumped. | Write re-mapped values as new revisions with `known_at` = now. Never rewrite past as-of answers; replay reports state which `mapping_version` each period used. |

## Build order

1. Fact ingest from the SEC XBRL APIs for a handful of canonical concepts, keyed by accession and joined to the acceptance time, for backfill.
2. Restatement revisions, with as-of tests showing that a value restated later never appears in an earlier as-of query.
3. Table-driven boundary test for `balance_tolerance_pct`: |`total_assets` - (`total_liabilities` + `stockholders_equity`)| / `total_assets` x 100 &gt; `balance_tolerance_pct` marks the fact suspect.
4. Live parsing of the filing's own inline XBRL, plus the nightly reconcile against the SEC APIs.
5. Backfill from bulk as-filed data, including delisted companies.
6. Earnings calendar ingest with revisions and the projected, confirmed and reported statuses.
7. Derived values (Q4, trailing sums) gated by `concept_type`, with `known_at` = the latest input's `known_at`.
8. Estimates, only after a vendor's point-in-time history and licence have been checked.

## Candidates to evaluate

- **SEC XBRL APIs (companyfacts, frames on data.sec.gov)**: Free as-filed facts with accession and filed date. Verify the update delay after acceptance and how amendments appear.
- **SEC Financial Statement Data Sets**: Bulk as-filed data for backfill. Verify how far back it goes and whether it covers delisted filers.
- **Arelle (open-source XBRL processor)**: Candidate parser for inline XBRL in filing packages. Verify inline XBRL support and performance at our filing volume.
- **Sharadar core fundamentals (via Nasdaq Data Link)**: Verify that its as-reported dimensions and filing dates are point-in-time and that it includes delisted companies.
- **S&P Compustat point-in-time products**: Enterprise dataset. Verify point-in-time snapshot coverage and the licence for automated and LLM use.
- **LSEG I/B/E/S or FactSet Estimates**: Consensus estimates. Verify that history is point-in-time (consensus as of each date) and check the licence terms.
- **Wall Street Horizon**: Corporate event calendar. Verify the confirmed and projected flags, time-of-day fields and change history.

## Open questions

- Does any affordable vendor offer truly point-in-time consensus history, or do we start our own snapshots and accept that early replays have no estimates?
- Should vendor fast actuals (reported EPS minutes after a release) be ingested, given that vendors parse them from untrusted press releases?
- How should `scheduled_event` offsets behave for earnings events whose `time_of_day` is unknown?
- How many canonical concepts does v1 need, and who owns the mapping table?
- Are non-US filers (IFRS tags, 20-F and 6-K) in scope?
