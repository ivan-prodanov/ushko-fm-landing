# Point-in-time data store

**Deterministic code** · Append-only facts, each stamped with when it became known.

The store holds the system's record of the outside world and of its own account. Every Observation from market, filings, world events, fundamentals, macro and account is appended with `event_time` (when it happened), `known_at` (when we could first have known it) and `ingested_at` (when this row was written). Every read is an as-of read, and the server caps it at the session clock. Agents pull from the store through tools, ushko gets its ordered stream, risk reads prices and freshness from it, and replay reads the same rows in `known_at` order, so live runs and backtests see history the same way without look-ahead.

[← System design overview](../architecture.md)

## Responsibilities

- Ingest observations from market, filings, world events, fundamentals and macro, and account events from risk over `risk-store`. Each payload is validated against its kind's versioned schema, and exact duplicates are dropped on (`vendor`, `vendor_ref`, `content_hash`).
- A single sequencer writes every row. In the insert transaction it assigns `observation_id`, a gap-free `stream_seq`, `ingested_at` and, for live rows, `known_at` = max(session clock, last assigned `known_at`), so `known_at` never goes backwards.
- Keep every fact append-only and bitemporal. A correction is a new row with the same `fact_key`, a higher `revision` and `supersedes` set. No row is ever updated in place.
- Answer as-of reads for agents, ushko, risk and replay through one code path. It returns only rows with `known_at <= as_of`, each at its latest revision as of then, and the server caps `as_of` at the session clock. Each query is logged with `query_id`, `as_of`, `executed_at` and `result_hash` so it can be reproduced.
- Publish the ordered observation stream to ushko with a durable cursor for each consumer, so ushko can resume after downtime and detect any gap or duplicate.
- Serve `PriceCheck`, `SourceHealth` and `EvidenceLookup` to risk. `age_ms` is measured from the event time of the price used (`quote_at` for quote snapshots, `last_at` for last trades, `bar_end` for bars), and a quote feed is required for `PriceCheck` in paper and live. `venue_state` comes from the point-in-time session calendar and is overridden by halt observations. `SourceHealth` goes to risk every `health_heartbeat_s`, because risk treats 3 missed heartbeats as market stale. `SourceHealth.last_known_at` is the newest `known_at` of a data observation from the source. Heartbeats and polls never advance it, and for market only `quote.snapshot` and `bar.1m` rows count. `last_liveness_at` records the last adapter heartbeat or successful poll. The store sets `SourceHealth(market).status` down when the sequencer host's time-sync offset exceeds the contract's `max_clock_skew_ms` (1000), or a market price row (`quote.snapshot` or `bar.1m`) arrives with `event_time - known_at > max_clock_skew_ms`. It returns to ok when the offset is within the threshold and the next market price row has `event_time - known_at <= max_clock_skew_ms`. This is the contract's market-`SourceHealth`-down check. Worker skew against `max_worker_skew_ms` (2000) stays alert-only.
- Own the instrument master and the calendars as point-in-time data. Ticker-to-`instrument_id` lookup is as-of, because tickers get reused. Delisted instruments stay, with `valid_to` set. A symbol change keeps its `instrument_id`, futures are stored per contract and crypto per venue, and a revised earnings or macro schedule is stored as a new revision.
- Store corporate actions (splits, dividends, symbol changes, delistings) as observations, with `known_at` = announcement receipt and `ex_date` in the payload. Ushko and risk see each one before it takes effect and can suspend price levels.
- The store evaluates a replay session's `universe_rule` as of each simulated date from the point-in-time Instrument master (`valid_from`/`valid_to`, delisted instruments included) and `universe.member` observations (structured, `known_at` = membership announcement receipt), and serves the result to risk on `store-risk`. Kinds are `index_membership`, `listing_filter` and `static_list`. `static_list` returns `params.instrument_ids` that are valid (`valid_from`/`valid_to`) as of each simulated date.
- Feed replay. The replay feeder is the only owner of the replay clock. Historical rows are released in (`known_at`, `stream_seq`) order up to a pinned `dataset_cutoff`, the clock advances to the next visible `known_at` or the earliest timer registered by ushko or risk, only when no agent run is pending start or in flight, and the same market rows go to risk's `SimBroker`. Rows and timers written while the clock is held are released at that clock as soon as the barrier clears, before the clock advances.
- Keep free text apart from structured payloads, as content-addressed blobs behind `text_ref` marked `trust: untrusted_text`. Text leaves the store only as fenced, escaped, truncated excerpts with a fresh random nonce in each fence. The store builds every fence; consumers never re-fence. The fence routine is also exposed as a library function for the agents harness, which uses it only for long strings inside structured payloads.
- Enforce vendor licence flags (`store_full_text`, `llm_allowed`, `retention_days`, read from vendor config and the observation payload): no text blob is kept when `store_full_text` is false (hash only); `read_text` and the excerpt path refuse `llm_allowed` false with `LICENCE_RESTRICTED` and return a labelled "text withheld (licence)" stub for packs; blobs are deleted after `retention_days`, and pinned rows keep only the content hash for restricted text.
- Account rows never contain `broker_order_id`, `broker_fill_id` or `account_ref`. Risk omits them from `AccountEvent` snapshots at the source, and the store rejects account payloads containing them at schema validation. Account payload snapshots are validated against the contract's view types (`OrderView`, `FillView`, `Bracket`, `PositionView`, `RiskState`).
- Pin every row that a journal entry, a `RiskDecision` or a `ContextPack` references, such as evidence ids, `price_observation_id` and trigger ids. Pinned rows are exempt from retention, so evidence checks and audits still resolve years later. For restricted text, a pinned row keeps only the content hash.
- Run the world-events adapter and aggregator in the ingest layer as deterministic code. The aggregator folds each eligible `event.report` into its event inside the same sequencer transaction, so any `event.state` revision it causes shares the report's `known_at` and takes the next `stream_seq`. A dwell timer on the session clock writes the revision that moves an event to `confirmed`, with the timer's time as `known_at`. On restart the aggregator rebuilds open events and running dwells from their reports and `source.health` rows. The store writes a `source.health` row at each `SourceHealth(events)` change, publishes operator-curated code lists as `event.code` rows through its admin path, and keeps the publisher registry, the taxonomy map and `EventRulesConfig` as versioned operator config in its admin log, never readable by agents.
- Keep `event.state` rows in series: `live` for every live-recorded row, whatever `rules_version` it carries, and one series per `rules_version` re-derived offline, which never overwrites another. `fact_key` = (series, `event_id`). As-of reads, `EvidenceLookup` and the replay feeder return only the reader's series: `live` in paper and live, the one `ReplaySessionConfig.events_rules_version` pins in replay. A series re-derived from live-recorded reports is `pit_quality` exact. Event backfill uses `known_at` = vendor first-publish + `backfill_known_at_lag_s` with `pit_quality` estimated, and the backfill validator refuses an archive that disagrees with live-recorded reports over the overlap.

## Inputs

| From | What |
|---|---|
| [Market data](market.md) | Quotes and last trades for allowed instruments, finalized 1m and 1d bars, corporate actions, halts and session status, over `market-store`. |
| [Filings, news](filings.md) | Filing metadata (form type, accession number, filer CIK, acceptance time, item codes) as structured payload, plus filing bodies and news headlines and bodies as `untrusted_text` blobs, over `filings-store`. |
| [Fundamentals](fundamentals.md) | Reported statement items per period, as first reported, plus estimates if licensed, over `fundamentals-store`. A restatement is a new revision of the same `fact_key`. |
| [Macro events](macro.md) | Economic calendar entries (`macro.calendar`) with schedule revisions; releases (`macro.release`) as vintages, with later revisions stored as new revisions; consensus forecasts as separate `macro.consensus` observations with their own `known_at`; statements as untrusted text, over `macro-store`. |
| [Risk and execution](risk.md) | `AccountEvent`s (order, fill, bracket, position, `risk_state`) written as Observations with source `account` and `Scoped` set, over the contract-added `risk-store` edge. Payloads containing `broker_order_id`, `broker_fill_id` or `account_ref` are rejected at schema validation. Risk also writes an `account.risk_state` snapshot after every reconciliation (every `recon_interval_s`, 60 s), even if nothing changed, which serves as the account heartbeat. |
| [Risk and execution](risk.md) | Synchronous `PriceCheckRequest` { `Scoped`, `instrument_id`, `max_age_ms` taken from risk's `max_price_age_s`, `as_of?` } over `store-risk`. The request shape is a store extension. |
| [Risk and execution](risk.md) | Synchronous `EvidenceLookup` request { `Scoped`, `intent_id`, `observation_ids[]`, `as_of`, `event_ids[]`, `events_as_of` } over `store-risk`, backing risk's evidence check (check 8). Risk sets `as_of` = min(`intent.created_at`, `received_at`), `event_ids` = `RunGrant.event_refs` and `events_as_of` = `received_at`. |
| [Ushko](ushko.md) and [Risk and execution](risk.md) (replay only) | Timer registrations on the session clock (due times of ushko's time triggers and risk's timed actions). The replay feeder advances the clock to the earliest one and fires it. Ushko sends `StepAck` after each step and `BarrierUpdate` { `runs_pending`, `runs_in_flight` } whenever either count changes; risk sends `SimStepAck` after each step. The feeder advances only when both counts are 0. |
| [LLM agents](agents.md) | Tool calls (`get_bars`, `get_observations`, `read_text`, `get_calendar`, `get_account`) over `agents-store`. The model reaches these five tools through the agents harness, which applies tighter per-run budgets (`max_store_queries` 10, `limit <= 200`); the store caps (`max_queries_per_run` 50, `query_max_rows` 500) remain the hard backstop. Each call carries the run's `RunGrant` (signed by ushko, verified with ushko's public key), and each becomes an `AsOfQuery` with a `query_id`. |
| [Ushko](ushko.md) | `StreamAck` with its durable cursor, and as-of read requests at the wake's `as_of` for building a `ContextPack`. These are requests on `store-ushko`; the data flows from the store to ushko. |
| operator | Backfill jobs, instrument master edits, schema mappings and retention changes. Each is recorded in the store's admin log with the operator and time. No agent can call these. |
| [World events](events.md) | Vendor event records over `events-store`, normalized into `event.report` rows (trust structured, text-derived fields marked `derived_from_untrusted`), plus adapter liveness. The aggregator in the ingest layer writes `event.state` revisions from them, and the store writes `source.health` rows at each `SourceHealth(events)` change. `event.code` rows come from the store's admin path, not from this edge. |

## Outputs

| To | What |
|---|---|
| [Ushko](ushko.md) | `StreamBatch` of new live Observations in (`known_at`, `stream_seq`) order, including account rows for ushko's own session only, plus `SourceHealth` on every change and every heartbeat. |
| [Ushko](ushko.md) | `QueryResult` for context packs: structured rows, plus untrusted excerpts already fenced and escaped by the store, or a labelled "text withheld (licence)" stub when `llm_allowed` is false, as of the wake's `as_of`. Ushko passes them through unchanged and never re-fences them. |
| [LLM agents](agents.md) | Tool results (`QueryResult`, bars, calendar events, fenced excerpts) or error codes such as `AS_OF_AFTER_CLOCK`, `RUN_BUDGET` and `LICENCE_RESTRICTED`. Pull only: the store never pushes to agents and never starts a run. |
| [Risk and execution](risk.md) | `PriceCheck` { `Scoped`, `instrument_id`, `as_of`, `ref`, `last?`, `last_at?`, `bid?`, `ask?`, `price_observation_id`, `price_source`, `price_event_time`, `price_known_at`, `age_ms`, `receipt_lag_ms`, `quality`, `stale`, `venue_state`, `adv_quantity?`, `adv_lookback_d`, `volume_source` }, answered within `price_check_timeout_ms`. |
| [Risk and execution](risk.md) | `EvidenceLookup` result { `Scoped`, `intent_id`, `found[{ observation_id, known_at, revision, source, kind, event_id? }]`, `missing[]`, `lookahead[]`, `events[{ event_id, status, observation_id, known_at }]`, `served_at` }. |
| [Risk and execution](risk.md) | `SourceHealth` per source on change and every `health_heartbeat_s` (10 s) on `store-risk`. Risk uses it for `stale_feed_halt_s` and `stale_feed_flatten_s`, and treats 3 missed `health_heartbeat_s` intervals as market stale for those timers, so the heartbeat must be sent every `health_heartbeat_s`. |
| [Risk and execution](risk.md) (replay only) | The replay universe: the instruments that the session's `universe_rule` admits as of each simulated date, over `store-risk`. |
| [Risk and execution](risk.md) (replay only) | Released market observations, in clock order, for risk's `SimBroker` to match resting orders against, plus firings of risk's timers, over `store-risk`. |
| session clock (replay) | The feeder owns the replay clock. It moves to min(`known_at` of the next batch, earliest timer registered by ushko or risk) only after the run barrier clears, and fires the timers due at that time. |

## Carried over from Ushko

- Ushko's stored baselines and catch-up after downtime become per-consumer stream cursors: ushko resumes from its last acked `stream_seq` instead of polling again.
- Ushko's polling adapters and change detection become ingest adapters for sources that only offer polling (filing indexes, economic calendars), with `content_hash` as the baseline.
- Ushko's activity log and dashboard become the ingest dashboard: last `known_at`, lag, reject and quarantine counts, and injection-scan hits for each source.

## Design decisions

1. Each row has three times: `event_time`, `known_at` and `ingested_at`. Reads filter on `known_at`. Re-running a past query also filters on `ingested_at <=` its original `executed_at`, and a replay session also filters on `ingested_at <= dataset_cutoff`.

   *Why:* A backfill can legitimately add a fact with a past `known_at`. Without the `ingested_at` bound, a past query could not be reproduced exactly, and the same replay window could change after every backfill.

2. A bar's `event_time` is the bar's end, and the bar is stored only after it is finalized, with `known_at` = receipt of the final bar. Forming bars are not stored as bars, and the vendor's post-close correction to a daily bar is stored as a revision.

   *Why:* If a bar were timestamped at its start, or a forming bar treated as final, the 09:30 to 16:00 daily close would be visible at 09:30. That is the most common look-ahead bug in backtests.

3. Prices are stored raw, as recorded. Split and dividend adjustments and futures continuous series are computed at read time, from action and roll observations with `known_at <= as_of` and `ex_date <= as_of`.

   *Why:* Vendor-adjusted history includes splits and rolls that had not happened yet at T, which is look-ahead. An announced split whose ex-date has not passed must not adjust anything.

4. `stream_seq` is gap-free because the single sequencer increments a counter row inside the insert transaction. A database sequence or identity column is not used.

   *Why:* Sequences in PostgreSQL and similar databases skip values on rollback, and with concurrent writers commit order differs from sequence order. Consumers would then see false gaps or miss rows.

5. `Scoped`, `agent_id` and `thesis_id` come from the run's `RunGrant` (signed by ushko, verified with ushko's public key), never from tool arguments, and the `as_of` ceiling is the session clock, which replay holds while the run is pending or in flight. Calls after `RunGrant.not_after` fail with `TOKEN_INVALID`. An explicit `as_of` later than the session clock fails with `AS_OF_AFTER_CLOCK` and is not silently clamped. Account reads are limited to the grant's session and `agent_id` (all of that agent's theses, matched on `AccountEvent.agent_id`). `account.risk_state` rows are the exception: they are account-wide and readable by any run in the session.

   *Why:* A confused or prompt-injected model cannot widen its view, read another session or another agent's account rows, or query after its grant has expired.

6. Free text never goes into payload fields. The schema declares every payload string field as one of three types: enum (a closed list in the schema); code (matches `^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$`, so no spaces, optionally checked against a versioned code list in adapter config); or a typed format (Ts, date, Dec, ISO 3166 alpha-2, ISO 3166-1 alpha-3, ISO 4217, IANA time zone, or an https URL on an allowlisted host; world-event country codes are alpha-3, while `macro.release.country` stays alpha-2). Arrays of these are allowed. Adapters map vendor values into these types in `normalize()`. A value that fails its declared type is a schema reject: it is quarantined and counts toward `schema_reject_alert_pct`. Display names, headlines and other prose go to the text blob behind `text_ref` and are never `where` paths. Vendor fields computed from text, such as sentiment scores or topic tags, are marked `derived_from_untrusted` in the schema.

   *Why:* Condition `where` predicates, `PriceCheck` and risk can then never read attacker-written text. Marking derived fields shows which structured numbers an attacker can still move by publishing text. A code cannot carry a sentence, so a `where` predicate never reads attacker prose.

7. Excerpts are fenced as `<untrusted-{nonce} source=.. id=..>`...`</untrusted-{nonce}>`, with a fresh random nonce for each excerpt. Control and zero-width characters are removed, any fence-like tag inside the text is escaped, and the excerpt is cut to `max_untrusted_excerpt_chars`. The store builds every fence; consumers never re-fence.

   *Why:* With a fixed `</untrusted>` tag, injected text could close the fence and pose as system or tool content. A nonce it cannot predict stops that.

8. There is one stream ordered by (`known_at`, `stream_seq`). It is delivered at least once from a transactional outbox, with a durable cursor per consumer and per `Scoped`.

   *Why:* This is Ushko's stored-baseline pattern: catching up after downtime means reading from the cursor, and consumers dedupe on `observation_id`.

9. The store's replay feeder is the only owner of the replay clock. It advances to min(next visible `known_at`, earliest timer registered by ushko or risk) and is frozen while any run in the session is pending start or in flight, so agent queries see exactly the wake's `as_of`. Agent latency is charged only by risk's `SimBroker`, using `replay_run_latency_s` from `ReplaySessionConfig`.

   *Why:* This keeps the data each run sees deterministic, while fills are not simulated at prices from before the agent finished thinking. With one clock owner, timers and data releases cannot race.

10. Start with PostgreSQL plus TimescaleDB as the hot store and outbox. Export closed daily partitions to Parquet, read with DuckDB, for replay and research.

   *Why:* One transactional system is enough at hours-to-weeks data volumes. Immutable Parquet partitions with a `dataset_hash` make replay fast, reproducible and easy to copy between the Windows machines. ClickHouse can wait until scan volume needs it.

11. World-event state is recorded, not recomputed at read time. Replay releases the recorded `event.state` rows of the pinned series and never runs the fold. A rule change is re-derived offline into its own series. A live `rules_version` change is a journaled `config.change`, and the aggregator re-folds open events into the `live` series from that point.

   *Why:* The fold depends on dwell timers, registries as of each step, health and arrival order. Re-folding at read time could show a past session events it never saw. Health is stored as rows so re-derivation and replay see the same `SourceHealth(events)`. A series per rules version keeps every strategy report tied to the rules it traded under.

## Interfaces

### Agent query tools

*tool*

```ts
// Reached by the model through the agents harness, which applies tighter per-run budgets
// (max_store_queries 10, limit <= 200); max_queries_per_run 50 and query_max_rows 500 are the hard backstop.
// Each call carries the run's RunGrant (signed by ushko, verified with ushko's public key). Scoped,
// agent_id and thesis_id come from it, never from arguments; the as_of ceiling is the session
// clock. Calls after
// RunGrant.not_after fail with TOKEN_INVALID. as_of? defaults to the session clock; a later
// as_of fails with AS_OF_AFTER_CLOCK. Every call logs a query_id.
get_bars(instrument_id, interval: "1m"|"1h"|"1d", from: Ts, to: Ts,
         adjust: "none"|"splits"|"total_return" = "splits", as_of?: Ts)
  -> { query_id, as_of, bars: { bar_start, event_time /* bar end */, open, high, low,
       close, volume: Dec, revision }[], adjustments: observation_id[], truncated }
  // finalized bars only; 1h is aggregated from 1m rows visible as of as_of
get_observations(kinds[], instrument_ids?, event_time_from?, event_time_to?,
                 where?: Predicate[] /* structured fields */, limit <= query_max_rows, as_of?)
  -> QueryResult   // structured payload only; text appears as text_ref
read_text(observation_id, offset = 0, max_chars <= max_untrusted_excerpt_chars, as_of?)
  -> { query_id, observation_id, source, kind, known_at, next_offset?, excerpt }
  // excerpt = "<untrusted-{nonce} source=.. id=..>" + escaped text + "</untrusted-{nonce}>";
  // llm_allowed false -> LICENCE_RESTRICTED
get_calendar(calendar: "earnings"|"macro"|"session", instrument_id?, from, to, as_of?)
  -> { query_id, as_of, events: { observation_id, event_kind, scheduled_at,
       confirmed: boolean, revision }[] }
get_account(thesis_id?, kinds?: ("account.order"|"account.fill"|"account.bracket"
            |"account.position"|"account.risk_state")[], as_of?) -> QueryResult
  // order, fill, bracket and position rows: the grant's session and agent_id, across all of
  // that agent's theses,
  // matched on AccountEvent.agent_id; account.risk_state rows: the grant's session, readable by any run in it
  // (account-wide, no agent or thesis); no row carries broker_order_id, broker_fill_id or account_ref
// Errors: AS_OF_AFTER_CLOCK, LICENCE_RESTRICTED, NOT_FOUND_AS_OF, QUERY_LIMIT, RUN_BUDGET,
//         TIMEOUT, UNKNOWN_INSTRUMENT, TOKEN_INVALID
```

### ObservationRow, QueryLog and Pin (store extension)

*record*

```text
ObservationRow = Observation & {
  fact_key: string        // same for every revision of one fact, e.g. hash(instrument_id,
                          // kind, event_time) for bars, accession number for filings
  stream_seq: int64       // gap-free; counter row incremented in the insert transaction
  ingest_class: "live" | "backfill" | "account"
    // live: stream rows and reconnect gap-fill rows (known_at = receipt; streamed to ushko and
    // the risk price cache)
    // backfill: only historical loads whose known_at is set by rule; never streamed live.
    // account: risk-store rows
  pit_quality: "exact" | "estimated" | "unknown"
  known_at_rule: "receipt" | "vendor_publish+lag" | "scheduled_release+lag"
               | "period_end+deadline"
  first_received_at: Ts
    // the adapter worker's receipt time (RawItem.received_at), stamped before parsing; for
    // requeued rows, the original receipt. Diagnostics only, never known_at
  schema_version: string
  backfill_job_id?: string
  series?: string
    // event.state rows only: live for live-recorded rows, whatever rules_version they carry,
    // or the rules_version of a series re-derived offline; part of fact_key
}
// Unique (vendor, vendor_ref, content_hash). Indexes: (instrument_id, kind, known_at),
// (fact_key, revision), (stream_seq). Partitioned by day of known_at; account rows
// also by (mode, session_id).
// As of T: per fact_key, the max(revision) row with known_at <= T; plus ingested_at <= R
// when re-running a past query (R = its executed_at); plus ingested_at <= dataset_cutoff
// in replay. event.state rows come only from the reader's series: live in paper and live,
// the series ReplaySessionConfig.events_rules_version pins in replay.
QueryLog = { query_id, Scoped, agent_run_id?, caller: "agents"|"ushko"|"risk",
  tool, params, as_of, executed_at, observation_ids[], result_hash }
Pin = { observation_id, pinned_by: string /* journal entry_id, decision_id or
  context_pack_id */ }    // never removed by retention; restricted text keeps only its hash
```

### Observation stream (store-ushko)

*event*

```ts
// store -> ushko. At least once; ushko dedupes on observation_id.
StreamBatch = {
  from_seq: int64; to_seq: int64     // inclusive; next from_seq = previous to_seq + 1
  watermark_known_at: Ts             // no later batch has an older known_at
  observations: ObservationRow[]     // structured payload; text only as text_ref
  health: SourceHealth[]             // on change and every health_heartbeat_s
  Scoped?                            // set in replay: the replay session
}
StreamAck = { consumer: "ushko"; Scoped; acked_seq: int64; at: Ts }  // durable cursor
// Live known_at is monotonic, so (known_at, stream_seq) order equals stream_seq order.
// Account rows go only to the consumer with the same Scoped. Rows filtered out for
// this consumer are skipped inside the range, so ranges stay contiguous.
// Backfill rows (historical loads only) are never streamed live; replay reads them through
// the feeder. Reconnect gap-fill rows are ingest_class live and are streamed.
// Revisions are streamed with revision and supersedes set; ushko decides whether a
// revision can change a condition.
// Resume: the store sends from acked_seq + 1. A gap, or a cursor ahead of the head,
// stops ushko evaluating until it is resolved.
```

### PriceCheck request (store-risk)

*api*

```text
PriceCheckRequest = { Scoped, instrument_id, max_age_ms, as_of?: Ts /* <= session clock */ }
  -> PriceCheck = { Scoped, instrument_id, as_of, ref, last?, last_at?, bid?, ask?, price_observation_id,
       price_source: "quote" | "trade" | "bar_1m",
         // quote = quote.snapshot row, trade = last trade, bar_1m = bar.1m close
       price_event_time, price_known_at,
       age_ms, receipt_lag_ms, quality: "ok" | "suspect", stale, venue_state,
       adv_quantity?: Dec, adv_lookback_d, volume_source: "consolidated" | "single_venue" | "none" }
// Price used: the latest quote.snapshot with known_at <= as_of. If it has usable bid and ask
// (not crossed, locked or zero size):
//   price_source quote, ref = mid, price_event_time = quote_at. Otherwise, if it has last:
//   price_source trade, ref = last,
//   price_event_time = last_at, so a long-stale last trade is aged from the trade, not from a
//   keep-alive. In replay of
//   bar-only history: price_source bar_1m, ref = last = bar.1m close, price_event_time =
//   bar_end. Otherwise no price (stale).
// bid/ask: latest quote; left out if the quote is crossed, locked or has zero size.
// age_ms = as_of - price_event_time (quote_at, last_at or bar_end, as set above), not its
//   known_at, so a delayed message that just arrived still counts as old.
// receipt_lag_ms = price_known_at - price_event_time.
// stale is computed only while venue_state is pre|open|post|continuous: age_ms > max_age_ms
//   OR market SourceHealth != ok OR the price used has quality suspect OR no price found.
// adv_quantity: as-of ADV over adv_lookback_d from consolidated bar.1d volume, or single-venue
//   volume for crypto, with volume_source; absent when volume_source is none.
// venue_state: from the point-in-time session calendar (holidays, early closes), overridden
//   by an open halt observation. Crypto is continuous unless a venue maintenance or halt
//   observation is open.
// Served from an in-memory latest-price cache per instrument that the sequencer updates.
//   In replay the feeder builds the same cache, so the code path is the same.
// Errors: UNKNOWN_INSTRUMENT, TIMEOUT. Risk treats every error as stale.
```

### EvidenceLookup (store-risk)

*api*

```text
EvidenceLookupRequest = { Scoped, intent_id, observation_ids: Id[], as_of: Ts,
  event_ids?: Id[], events_as_of?: Ts }
  // as_of = min(intent.created_at, received_at); for open and add, event_ids =
  // RunGrant.event_refs and events_as_of = received_at
  -> EvidenceLookupResult = { Scoped, intent_id,
       found: { observation_id, known_at, revision, source, kind, event_id? }[]
         /* known_at <= as_of; event_id for event.state rows */,
       missing: Id[] /* not in the store, or not visible to the caller's Scoped: another session's
                        account rows; in replay, ingested_at > dataset_cutoff */,
       lookahead: Id[] /* exist with known_at > as_of */,
       events?: { event_id, status, observation_id?, known_at? }[]
         /* each event_id requested or in found: its latest event.state revision with
            known_at <= events_as_of, from the reader's series; status unknown if none */,
       served_at: Ts }
// Every requested id appears in exactly one list. Backs risk's check 8: missing ->
// EVIDENCE_MISSING, lookahead -> EVIDENCE_LOOKAHEAD.
// Risk treats any error or timeout as every id missing.
```

### Replay session and feeder

*config*

```yaml
ReplaySession = { Scoped /* mode replay */, window_from: Ts, window_to: Ts,
  dataset_cutoff: Ts      // from ReplaySessionConfig; max ingested_at visible; pins the dataset
  dataset_hash: string    // hash of the Parquet partitions read
  pit_min: "exact" | "estimated"   // rows below this pit_quality are excluded
  pricing: "quotes" | "bar_only"   // set by the coverage check at session creation
  instrument_ids[]
    // derived by the store, not taken from ReplaySessionConfig: the union over [window_from,
    // window_to] of the instruments universe_rule admits as of each simulated date; the
    // coverage set the feeder loads, not the tradable universe, which comes from universe_rule
    // per date
  universe_rule, replay_run_latency_s, events_rules_version }
  // from the journal's ReplaySessionConfig; event.state rows come only from the series it
  // pins: live (the recorded series) or a rules_version re-derived offline
// StepAck { consumer: ushko, Scoped, clock_at, acked_seq, fired_timer_ids[], runs_pending,
// runs_in_flight }: sent after ushko has evaluated every released row and fired timer, closed
// every due window and claimed its wake. SimStepAck { Scoped, clock_at, account_rows_written }:
// sent after the SimBroker has matched and risk has written the resulting account rows
// (known_at = clock).
// The feeder is the only owner of the replay clock. The clock never moves while a run is
// pending start or in flight. Loop:
// 1. Barrier: wait until ushko's latest StepAck or BarrierUpdate { Scoped, runs_pending,
// runs_in_flight } shows both at 0. A wake ushko has claimed or re-opened for a retry is
// pending until start_run or dead_letter. A started run is in flight until end_run or a timeout
// ushko declares on wall time.
// 2. Held writes: if there are rows with known_at = clock and stream_seq above the last
// released (written while the clock was held, for example account rows from submit_intent, or a
// pending -> cancelled bracket after a journal ack timeout), or timers due at or before clock
// that were registered while it was held, release and fire them as a step at the same clock and
// go to 5.
// 3. next = min(smallest visible known_at > clock, earliest timer registered by ushko or risk
// on the session clock). Set clock = next.
// 4. Release every row with known_at = clock to ushko (StreamBatch) and the market rows to
// risk's SimBroker (store-risk), and fire every timer due at or before clock.
// 5. Wait for ushko's StepAck and risk's SimStepAck, as defined before.
// 6. If the step wrote rows with known_at = clock, or registered timers due at or before clock,
// release and fire them as another step at the same clock and go to 5. Otherwise go to 1.
// Repeat until window_to.
// Account rows that risk writes from SimBroker fills get known_at = the current clock and Scoped.
// FILL RULE (risk's SimBroker): an order that results from an agent intent fills only against
//   bars or quotes whose interval starts at or after intent.created_at + replay_run_latency_s.
//   An order risk originates itself (exit legs, exit resizes, flatten, max_holding close) fills
//   only against intervals that start at or after its submit time. Limits fill on trade-through.
//   A gapped stop fills at the first price beyond the stop. A bar that spans both stop and
//   target fills the stop first. Fill qty <= bar volume x sim_max_bar_participation_pct / 100
//   (default 10). sim_slippage_bps is applied adversely to market and stop fills. There are no
//   fills while the venue is halted or closed.
// The journal records ReplaySessionConfig and dataset_hash, so a replay can be re-run on the
// same data. LLM output is still not deterministic.
```

### Store configuration (store extension)

*config*

```yaml
store:
  ingest: { backfill_known_at_lag_s: 60, schema_reject_alert_pct: 1,
            max_worker_skew_ms: 2000,
              # alert-only diagnostic; entries block on the contract's max_clock_skew_ms (1000)
            require_realtime_market_feed: true }   # a quote feed is required for PriceCheck in paper and live
  sources:
    # expected_now comes from the calendar. Status for market and account comes from
    # last_known_at (data rows only). Filings, events, fundamentals and macro use last_liveness_at
    # (adapter heartbeats or successful polls), because silence is normal for them.
    market:       { expected_interval_s: 5,    calendar: session, stale_after_s: 60,
           down_after_s: 120,    lag_warn_s: 30 }
      # 2 x quote_keepalive_s; last_known_at from quote.snapshot and bar.1m rows only; bar_only
      # replay sessions: stale_after_s 180, down_after_s 360 (see bar_only_floor_s)
    filings:      { expected_interval_s: 300,  calendar: always,  stale_after_s: 1800,
         down_after_s: 7200,   lag_warn_s: 600 }
    events:       { expected_interval_s: 60,   calendar: always,  stale_after_s: 600,
         down_after_s: 3600 }
      # liveness-judged; never trips the kill switch; a source.health row at each status
      # change; unknown vendor categories above schema_reject_alert_pct also mark it stale;
      # while not ok the confirmation dwell cannot complete, and risk rejects opens and adds
      # with an event set (EVENT_UNCONFIRMED)
    fundamentals: { expected_interval_s: 3600, calendar: always,  stale_after_s: 86400,
        down_after_s: 172800, lag_warn_s: 86400 }
    macro:        { expected_interval_s: 3600, calendar: always,  stale_after_s: 7200,
         down_after_s: 86400,  lag_warn_s: 120 }
    account:      { expected_interval_s: 60,   calendar: always,  stale_after_s: 120,   down_after_s: 600 }
      # 120 = 2 x recon_interval_s; heartbeat = risk's per-reconciliation account.risk_state row
  queries: { query_max_rows: 500, max_queries_per_run: 50, query_timeout_ms: 5000,
             price_check_timeout_ms: 200 }   # hard backstop; the agents harness budgets are tighter
  text: { strip_control_and_zero_width: true, fence_nonce_bytes: 8 }
    # licence flags come from vendor config and payload
  stream: { health_heartbeat_s: 10 }   # to ushko and risk; risk treats 3 missed as market stale
  replay: { default_pit_min: exact }   # replay_run_latency_s comes from ReplaySessionConfig
  # bar_interval_s (60), bar_finalize_lag_s (60) and bar_only_floor_s (180) are contract OTHER PARAMETERS
  retention:
    hot_days: 90                 # then partitions move to Parquet, still queryable
    raw_quote_days: 30           # then only 1m and 1d bars; pinned rows are kept
    replay_paper_account_days: 90
    live_account_days: never
    text_blobs: deleted after the vendor's retention_days,
        else kept while any row references them; pinned restricted text keeps only its hash
  disk_free_min_pct: 15
# Example defaults, not recommendations. The store holds no risk limits: staleness
# uses the max_age_ms that risk sends.
```

## Failure modes

| What breaks | How we notice | What happens |
|---|---|---|
| Late or delayed data: vendor lag, a reconnect that replays buffered messages, or a delayed feed mistaken for a real-time one. | For each source and kind, track lag = `known_at - event_time` against `lag_warn_s`. A constant, large offset, or a vendor flag marking the feed as delayed, means the feed is not real time. | Store each row with its true `known_at` and never backdate it. Reconnect gap-fill rows are `ingest_class: live` with `known_at` = receipt, so ushko and the risk price cache still see them. `SourceHealth` stays stale while lag is over the threshold. Because `PriceCheck` ages from the price's event time, risk rejects entries on old prices even when they just arrived. With `require_realtime_market_feed`, a quote feed is required for `PriceCheck`, and a delayed market feed keeps the market source stale in paper and live. |
| A backfill would leak future knowledge: restated values with no originals, missing or wrong publish times, a survivors-only universe, or historical consensus figures with no snapshot time. | A backfill validator flags rows whose publish time is missing or earlier than `event_time` or the scheduled release. It also flags values that are the same across every revision, instruments with no delisted peers, and mismatches against live-recorded rows for overlapping periods. | `known_at` is set by a conservative rule (vendor publish + `backfill_known_at_lag_s`, scheduled release + lag, or period end + filing deadline when unknown), and rows are tagged with `pit_quality`. Replay excludes `unknown` rows by default, and a backfill never writes or changes `ingest_class: live` rows. |
| A split or other corporate action takes effect while subscriptions, brackets or agent reasoning still use pre-split prices. | A corporate-action observation with `ex_date` arrives on the stream. At `ex_date`, the store compares the instrument's raw price series with the stated ratio. | The store streams the action as soon as it is announced. Ushko suspends absolute price-level leaves and sends a review wake; it never rescales. Risk checks its broker-held exits. Unadjusted reads (`adjust: none`) are marked with the action's id so agents cannot mix scales without seeing it. |
| Vendor schema drift: a renamed field, a type or unit change, or a new enum value. | Every payload is validated against the versioned schema for its kind at ingest. An alert fires when rejects for a source exceed `schema_reject_alert_pct` over a 5-minute window. | Rejected rows go to a quarantine table and are never silently coerced. The source is marked stale, so for market data risk halts after `stale_feed_halt_s`. The operator ships a new `schema_version` and mapping. Requeued rows get the requeue time as `known_at`, with `first_received_at` kept, so the stream stays in order. |
| Injected text tries to break out of its fence, or uses unusual characters to hide instructions. | At ingest, scan text blobs for fence-like tags, role markers, and control or zero-width characters, and count hits per source and per vendor. | Escape or remove them before any excerpt is built, wrap each excerpt in a fence with a fresh nonce, and record hits as a structured flag on the observation for the dashboard. Risk remains the final defence, because it never reads text. |
| Account events stop reaching the store (store down, or risk's writer stalled), so position conditions and context packs go blind. | The `account` `SourceHealth` goes stale when no `account.risk_state` snapshot arrives within `stale_after_s` (120 s, 2 x `recon_interval_s`); risk writes one after every reconciliation even when nothing changed. | Risk keeps account events in its own outbox and resends them, and the store dedupes on `content_hash`. Ushko is told the account source is stale and still sends its time-based review wakes. Risk never relies on the store for positions; the broker remains the source of truth. |
| Disk or IO saturation slows ingest and queries. | Watch ingest queue depth, p99 write latency, query timeouts, and free disk below `disk_free_min_pct`. | Shed load in this order: backfills, then exports, then research reads, then agent queries capped with explicit tool errors and never partial results. Market quotes for allowed instruments and account events are never shed. If `PriceCheck` misses `price_check_timeout_ms`, risk treats the price as stale and rejects the intent; resting broker exits are unaffected. |
| The store or its stream is down, or a restore from backup leaves a gap. | Consumers see a `stream_seq` gap or a cursor ahead of the head, or miss three heartbeats in a row (`health_heartbeat_s` x 3). | Ushko stops evaluating and alerts instead of guessing, and risk rejects new intents it cannot price-check and treats market as stale for its stale-feed timers. After recovery the store resumes from each consumer's last acked seq, and ushko sends `catch_up` wakes. After a restore, the sequencer starts above the highest seq any consumer has acked, and the operator resolves the gap explicitly. |
| The system clock steps backwards (NTP correction), or clocks differ across ingest workers on different Windows machines. | The sequencer sees its clock earlier than the last assigned `known_at`. Workers report their own receipt times, which are compared with the sequencer against `max_worker_skew_ms` (2000, an alert-only diagnostic). | `known_at` = max(clock, last `known_at`), so it never goes backwards, and a backwards step over 1 s raises an alert. Worker skew affects only diagnostics, because only the sequencer assigns `known_at`. A worker with too much skew is flagged on the dashboard until its time sync is fixed. The entry-blocking threshold is the contract's `max_clock_skew_ms` (1000). A sequencer host offset above `max_clock_skew_ms` marks `SourceHealth(market)` down. |
| Replay data is too coarse for the freshness checks: with only 1d bars, every intended trade during the session fails `max_price_age_s`, or fills are simulated at the wrong prices. | When a replay session is created, check for each instrument whether `quote.snapshot` rows cover the whole window, and otherwise whether `bar.1m` rows do. | If every instrument has quotes, set `pricing = quotes`. If some instruments have only 1m bars, set `pricing = bar_only`. `PriceCheck` uses `bar.1m` closes for them. For this session the store raises `SourceHealth(market)` `stale_after_s` to max(`store.sources.market.stale_after_s`, `bar_only_floor_s`) = 180 and `down_after_s` to max(`store.sources.market.down_after_s`, 2 x `bar_only_floor_s`) = 360. The session needs a replay limits file with `pricing_profile` `bar_only` (`max_price_age_s >= bar_only_floor_s`, `stale_feed_halt_s >= 2 x bar_only_floor_s`), which risk's loader enforces. `session.started` records `pricing`, and the report flags it. If any instrument has only 1d bars, refuse to start the session and list the missing coverage. The feeder never synthesizes `quote.snapshot` rows from bars, because that would fake freshness. No other limit or threshold changes for replay. |
| Retention would delete rows that the journal, a `RiskDecision` or a context pack references. | The retention job checks every candidate row against the `Pin` table. | Pinned rows are kept or moved to Parquet, never deleted, so evidence and price ids still resolve during audits and re-runs. For restricted text, a pinned row keeps only the content hash after `retention_days`. |
| The world-events feed goes stale or down. | `SourceHealth(events)` from `last_liveness_at` passes `stale_after_s` (600) or `down_after_s` (3600); the store writes a `source.health` row at the change. | No reports arrive, so no `event.state` revision is written and no event leaf pulses. A running dwell cannot complete and restarts after recovery. Risk rejects opens and adds with an event set (`EVENT_UNCONFIRMED`); reduce and close are unaffected. Packs show the status. It never trips the kill switch. |
| A world-event record cannot be fully mapped: an unknown vendor category, entity or publisher. | Unknown-category, unresolved-entity and unknown-publisher rates on the ingest dashboard; unknown categories count toward `schema_reject_alert_pct`, ignored ones do not. | A category on the ignore list is dropped and metered. An unknown category is a schema reject: quarantined for remapping, and above the alert threshold `SourceHealth(events)` is stale. An unknown entity is dropped from that report, and an unknown publisher is tier 3, which counts zero. Nothing is guessed; the operator adds codes forward-only, stamped `registry_version`. |
| A vendor's event archive was re-scored or edited after the fact. | The backfill validator compares the archive with live-recorded `event.report` rows over the overlap. | Refuse the archive, or load only an archive whose original versions are kept, as its own series with `pit_quality` estimated. A backfill never writes or changes live rows. |

## Build order

1. The observation table, instrument master and single sequencer, with a gap-free `stream_seq`, monotonic `known_at`, finalized-bar ingest and dedupe. Start recording live quotes and 1m and 1d bars for a few US equities on day one, because recorded live data is the only exact point-in-time history.
2. The as-of read engine and the five agent tools with `RunGrant` verification, fence escaping, licence-flag enforcement and schema rejection of broker ids in account payloads. Add property tests that no returned row has `known_at > as_of` and that no excerpt can close its own fence.
3. The outbox stream to ushko with durable cursors, then `SourceHealth` with its heartbeat to risk, then `PriceCheck` with the latest-price cache, then `EvidenceLookup`.
4. The `account` source over `risk-store`, with per-session scoping, account heartbeats (`stale_after_s` 120), `get_account` and pinning.
5. The replay feeder with `dataset_cutoff`, the run barrier (`StepAck`, `BarrierUpdate` and `SimStepAck`), ushko and risk timers on the session clock, point-in-time `universe_rule` evaluation and feeding risk's `SimBroker`, plus Parquet export of closed partitions for DuckDB.
6. The corporate-action and point-in-time calendar pipeline, then the backfill pipeline with its validator and `pit_quality`, then filings text with licence flags, fundamentals and the macro calendar, releases and consensus.
7. Table-driven boundary tests for the store's `*_pct` thresholds, each at the boundary, one step below and one step above: `schema_reject_alert_pct` (rejects x 100 / rows in the 5-minute window &gt; value raises the alert) and `disk_free_min_pct` (free x 100 / capacity &lt; value starts load shedding).
8. World events: the `event.report`, `event.state`, `event.code` and `source.health` schemas with the ISO 3166-1 alpha-3 format, the publisher registry and taxonomy map in the admin log, the adapter, the aggregator inside the sequencer transaction with its dwell timer and restart rebuild, `SourceHealth(events)` on liveness, and the `event.state` series (`live` and re-derived) in `fact_key` and the as-of read. Start recording live as soon as the licence allows.

## Candidates to evaluate

- **PostgreSQL + TimescaleDB**: Transactional ingest, revisions and the outbox in one system, with hypertables for time series. Current vendor docs (the vendor is now Tiger Data) list Windows 10, 11 and Server as self-hosted platforms. Some features, compression among them, are under the Timescale License rather than Apache 2.0, so check the terms. Slower than columnar stores for multi-year scans.
- **ClickHouse**: Very fast columnar scans for replay and research. Revisions can be handled with ReplacingMergeTree or argMax at query time. Transactions are weak, there is no built-in outbox, and it is more to operate. Evaluate it once scans outgrow Postgres.
- **DuckDB + Parquet**: Embedded with no server, and strong for replay over immutable partitions on any machine. Only one process can write to a database file, so it is not the live ingest path; use it as the cold tier.
- **QuestDB**: A time-series database with fast ingest and an ASOF JOIN, which its docs say is non-deterministic on out-of-order data. It is weaker for text, revisions and transactions. Evaluate it as an alternative hot store for market data only.
- **Postgres outbox with LISTEN/NOTIFY, NATS JetStream, or Redis Streams**: Stream transport candidates for `store-ushko`. The Postgres outbox avoids a second system. The other two add replayable consumer groups at extra operational cost, and `stream_seq` must still come from the sequencer.
- **Local filesystem or an S3-compatible object store**: Storage for content-addressed text blobs and Parquet partitions. Check the license and support status of any self-hosted object store before choosing one.

## Open questions

- Which market data entitlement is needed? Paper and live need real-time quotes for allowed instruments. Do the vendor's terms allow storing recorded data indefinitely for replay?
- Are 1m bars enough to simulate fills in replay at hours-to-weeks holding periods, or must quotes be kept longer than `raw_quote_days`?
- Should agents get full-text search over untrusted text, or only structured metadata plus `read_text` by id? Search is useful, but it gives injected text more ways to steer an agent.
- Should the store record each model's training-data cutoff and mark replay windows before it as contaminated, given that replay cannot remove what the LLM already knows?
- Where should the store run in the Windows farm: natively on a dedicated machine, or under WSL2 or Docker? Which TimescaleDB extensions (for example the Toolkit) are available on Windows, which this review did not verify?
- When a filing's EDGAR acceptance time and its public dissemination time differ, which one should backfilled `known_at` use? Using the later one is conservative, but it has to be available from the vendor.
