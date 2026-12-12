# Market data

**Outside system** · Prices, quotes, venue status and corporate actions, stamped on arrival.

The market source supplies bars, top-of-book quotes, trading status and corporate actions for the instruments in the watch universe. Its adapter runs in the store's ingest layer and turns vendor messages into immutable Observations with source "market". It is the only source whose staleness can halt trading, because risk prices every intent from it through `PriceCheck` and sizes orders against average daily volume computed from its daily bars.

[← System design overview](../architecture.md)

## Responsibilities

- Stream 1-minute bars, quote changes and trading status for the watch universe: `allowed_instruments`, open positions and an operator research list.
- Store a quote on change, at most once per `quote_sample_min_interval_s`, and a keep-alive `quote.snapshot` every `quote_keepalive_s` (30) when the quote is unchanged. A keep-alive is written only when the vendor has confirmed the quote within that interval, either by a vendor quote message or by a snapshot the adapter requests by REST when the stream sends none. Its `quote_at` is the vendor's confirmation time. A keep-alive is never synthesized from the adapter's cache, and a connection heartbeat is not a confirmation.
- Record the daily bar twice. Revision 0 is written after the primary listing venue's closing auction print arrives, or `close_print_wait_s` after the scheduled close, whichever is first. Revision 1 is the end-of-day batch value.
- Ingest corporate actions (splits, reverse splits, cash and stock dividends, symbol changes, mergers, spin-offs, delistings) at announcement, with a revision when they take effect. A vendor action type the adapter does not model becomes `corp_action.other` and raises an operator alert. Prices stay unadjusted.
- Maintain the Instrument master and session calendars, including holidays and early closes. Map vendor identifiers to a stable `instrument_id`, and record each symbol change as a new `valid_from`/valid_to version.
- Supply consolidated daily volume, from which the store computes as-of average daily volume (ADV) over `adv_lookback_d` for risk's `max_adv_participation_pct` check.
- Detect and fill stream gaps after reconnects, drop duplicate replays, and flag suspect prints without deleting them.
- Report connection liveness (connection state, last message or heartbeat time, gap events) for reconnects and gap backfill. The store records it as `SourceHealth(market).last_liveness_at`. `SourceHealth(market).last_known_at` advances only on stored `quote.snapshot` and `bar.1m` rows, so a connection that heartbeats but delivers no prices goes stale and drives risk's stale-feed halt.
- Provide replay history with honest `known_at`, including delisted instruments, so replays have no look-ahead and no survivorship bias.
- Crypto: price each instrument from one named venue, since there is no consolidated tape, and treat the session as continuous apart from venue maintenance windows, which are recorded as `status.venue`. FX: use dealer or broker quotes, which have no reliable volume, and record the daily bar cut-off as config (commonly 17:00 New York). Futures: store each contract separately with its daily settlement price. Any continuous series is built at query time from the contracts and a roll rule known as of the query time, never stored back-adjusted.
- normalize() maps vendor values into the store's declared payload string types: enums, codes (^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$) or typed formats such as ISO 4217. A value that does not fit is a schema reject, which the store quarantines; vendor descriptions go to `text_ref`.

## Inputs

| From | What |
|---|---|
| market data vendor (outside the harness) | Streamed minute bars, quotes or trades, trading status and halt messages, and heartbeats. |
| market data vendor (outside the harness) | Batch or REST pulls: final daily bars with consolidated volume, corporate actions, reference data and historical bars for backfill. |
| [Point-in-time data store](store.md) | The Instrument master and session calendars, read inside the store's ingest layer to map identifiers and to know when data is expected. |
| operator config | Watch universe, primary and cross-check vendors, and adapter parameters (versioned and journaled). |

## Outputs

| To | What |
|---|---|
| [Point-in-time data store](store.md) (market-store) | Observations of kinds `bar.1m`, `bar.1d`, `quote.snapshot`, `status.venue` and `corp_action.*`, all with trust structured. |
| [Point-in-time data store](store.md) (market-store) | New Instrument records and versions for listings, symbol changes and delistings, and session calendar entries. |
| [Point-in-time data store](store.md) (market-store) | Connection liveness and gap events, which the store records as `SourceHealth(market).last_liveness_at`; `SourceHealth(market).last_known_at` comes only from the stored `quote.snapshot` and `bar.1m` rows. These facts reach ushko via `store-ushko` and risk via `store-risk`; market has no other edge. |

## Carried over from Ushko

- Ushko's stored baselines and catch-up after downtime, reused as a per-stream cursor that drives gap backfill after a reconnect.
- Ushko's dashboard view of watched-system health, reused to show feed liveness per vendor connection.

## Design decisions

1. Store unadjusted prices only. Split and dividend adjustment happens at query time, using only corporate actions with `known_at` &lt;= `as_of`.

   *Why:* A back-adjusted history contains future splits and dividends, which is look-ahead in replay.

2. `event_time` is the exchange time or bar end. In live and paper, `known_at` is assigned by the store's single sequencer when it inserts the row: max(session clock, last assigned `known_at`). The adapter stamps `RawItem.received_at` when the bytes arrive, before parsing, and the store keeps it as `first_received_at` for lag diagnostics only. Gap fills after a reconnect are live rows and follow this rule. Historically backfilled intraday bars (`ingest_class` backfill) use the vendor's capture timestamp where it has one (for example a receive time taken at the vendor's capture server), otherwise `bar_end`, plus `backfill_known_at_lag_s`. Backfilled daily bars use that day's `daily_final_batch_at`.

   *Why:* The exchange time is earlier than the moment we could know a value. Using it as `known_at` would let replay act on data before we had it.

3. Backfilled history has only the final daily bar, known at `daily_final_batch_at`, while live also has a preliminary bar at the close. Replay logic that needs the close on the same day must use `bar.1m`.

   *Why:* This makes replay slightly more conservative than live for close-based logic, which is the safe direction. Synthesizing a preliminary bar from stored minute bars is an option, marked synthetic in `quality_flags`.

4. A daily bar is revised, not replaced. The preliminary value is revision 0 and the end-of-day value is revision 1, with supersedes set.

   *Why:* Late prints and the official close change values after the bell. Queries made before the batch must still return the preliminary value.

5. Store 1-minute bars, daily bars and quote changes. Do not store ticks.

   *Why:* With holding periods of hours to weeks, ticks are not needed. Quotes are needed for `PriceCheck` freshness and the price band.

6. ADV comes from consolidated daily volume only. If the pricing feed is single-venue, daily volume is taken from a consolidated end-of-day source and flagged in `volume_source`.

   *Why:* A single exchange carries a small share of US equity volume, so ADV from it would make `max_adv_participation_pct` far too permissive or far too strict depending on the venue.

7. Connection liveness (heartbeats or any message) drives only reconnects and `SourceHealth.last_liveness_at`. `SourceHealth(market).last_known_at` is the newest `known_at` of any stored `quote.snapshot` or `bar.1m` row across the universe, not per instrument. `expected_now` is true when any instrument in the universe is in a session the adapter subscribes to, per `Instrument.session_calendar`.

   *Why:* Heartbeats prove that the socket is open, not that prices flow. Measuring across the whole universe keeps an illiquid instrument from looking like an outage; its own age is reported as `PriceCheck.age_ms`.

8. `status.venue` has a scope: market (venue-wide, such as a market-wide circuit breaker or crypto maintenance) with `instrument_id` empty, or instrument (a single-name halt or limit-up-limit-down pause) with `instrument_id` set.

   *Why:* `PriceCheck.venue_state` must reflect both, and conditions must be able to tell them apart.

9. Each instrument has exactly one pricing source. A second vendor is used only for the end-of-day close cross-check and, if needed, for consolidated volume.

   *Why:* Mixing sources creates false price jumps and makes the evidence behind an intent ambiguous.

10. Record each vendor's licence terms as config: non-display (automated) use, storage for replay, dashboard display, redistribution. Licensed prices never appear on the public ushko.fm site.

   *Why:* Exchange data policies often treat automated trading as non-display use and may class a business account as a professional subscriber. Check both before paper and live.

## Interfaces

### MarketPayloads

*record*

```ts
// Observation.payload for source "market" (extends the contract; prices are Dec)
// Code = ^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$; Iso4217 = ISO 4217 currency code
MarketQualityFlag =
    price_jump|crosscheck_mismatch|crossed_quote|locked_quote|zero_size|ohlc_inconsistent|synthetic|clock_ahead
bar.1m | bar.1d {
  bar_start: Ts; bar_end: Ts              // event_time = bar_end
  open, high, low, close: Dec; volume: Dec; vwap?: Dec; trade_count?: number
  session: pre|open|post|continuous       // bar.1d = open session only
  status: preliminary|final; adjusted: false
  feed: consolidated|single_venue|dealer; volume_source: consolidated|single_venue|none
  settlement?: Dec                        // futures daily settlement
  quality: ok|suspect; quality_flags: MarketQualityFlag[]
}
quote.snapshot { bid?, ask?, bid_size?, ask_size?, last?: Dec; last_at?: Ts;
  quote_at: Ts; feed: consolidated|single_venue|dealer; quality: ok|suspect;
      quality_flags: MarketQualityFlag[] }  // event_time = quote_at = vendor confirmation time
status.venue { scope: market|instrument; venue_state: pre|open|post|closed|halted|continuous;
  halt_reason?: luld_pause|regulatory|news_pending|circuit_breaker|maintenance|other;
  halt_code?: Code; resume_at?: Ts }
corp_action.split { from: Dec; to: Dec; ex_date: date; status: announced|effective }
corp_action.dividend { amount: Dec; currency: Iso4217; ex_date: date; record_date?: date;
    pay_date?: date; kind: cash|stock|special; status: announced|effective }
corp_action.symbol_change { old_symbol: Code; new_symbol: Code; effective_date: date }
corp_action.merger { cash_per_share?: Dec; shares_per_share?: Dec; acquirer_instrument_id?: Id;
    effective_date?: date; status: announced|effective }
corp_action.spinoff { new_instrument_id?: Id; ratio: Dec; ex_date: date; status: announced|effective }
corp_action.delisting { effective_date: date; reason_code?: Code }
corp_action.other { vendor_action_type: Code; ex_date?: date; effective_date?: date }
  // any vendor description -> text_ref; alerts the operator
```

### SourceAdapter

*api*

```ts
// Shared by the market, filings, events, fundamentals and macro adapters (store ingest layer)
interface SourceAdapter {
  source: "market"|"filings"|"events"|"fundamentals"|"macro"
  mode: "stream"|"poll"|"batch"
  start(cursor: AdapterCursor): void          // resume from the stored cursor after downtime
  backfill(from: Ts, to: Ts): AsyncIterable<RawItem>
  normalize(raw: RawItem): Observation[]      // pure, deterministic; normalizer_version in payload
  liveness(): { connected: boolean; last_message_at: Ts; last_gap?: { from: Ts; to: Ts } }
}
RawItem { vendor; vendor_ref?; received_at: Ts; vendor_capture_at?: Ts; bytes_ref; content_hash }
AdapterCursor { source; vendor; stream_key; last_vendor_seq?; last_event_time?;
  last_known_at: Ts; updated_at: Ts }
// Live and paper: known_at is assigned by the store's sequencer at insert, max(session clock,
// last assigned known_at). RawItem.received_at, stamped before parsing, is kept as
// first_received_at for lag diagnostics only.
// Replay never calls adapters; it reads the store as of the simulated clock.
```

### MarketAdapterConfig

*config*

```yaml
market_adapter:                       # example defaults, configurable
  primary_vendor: <candidate>         # the one pricing source per instrument
  crosscheck_vendor: <candidate>      # end-of-day close check, consolidated volume if needed
  universe: allowed_instruments + research_list + open positions
  stored_kinds: [bar.1m, bar.1d, quote.snapshot, status.venue, corp_action.*]
  quote_sample_min_interval_s: 5      # store on change, at most this often
  quote_keepalive_s: 30  # keep-alive quote.snapshot when unchanged; vendor-confirmed only, never from cache
  close_print_wait_s: 900             # max wait for the closing auction print
  heartbeat_timeout_s: 15
  reconnect_backoff_s: [1, 2, 5, 15, 60]
  gap_backfill_max_h: 24              # longer gaps: SourceHealth down, operator alert
  daily_final_batch_at: "18:30 America/New_York"
  fx_daily_cutoff: "17:00 America/New_York"
  adv_lookback_d: 20
  price_jump_flag_pct: 20             # vs the last accepted print
  suspect_confirm_prints: 3           # consistent prints that clear a suspect state
  crosscheck_close_tolerance_bps: 10
  # clock skew uses the contract's max_clock_skew_ms (1000)
```

## Failure modes

| What breaks | How we notice | What happens |
|---|---|---|
| The stream disconnects or stalls silently. | No message or heartbeat within `heartbeat_timeout_s` while `expected_now` is true. | Reconnect with backoff and backfill the gap by REST. Gap rows are written with `ingest_class` live and `known_at` assigned by the store's sequencer at insert (receipt time), so ushko and risk see them on the stream. While data is missing, `SourceHealth` is stale, and risk applies `stale_feed_halt_s` and then `stale_feed_flatten_s`. |
| Duplicate messages arrive after a reconnect or a vendor replay. | The same (vendor, `vendor_ref`) or `content_hash` is already stored. | Drop exact duplicates and count them. A message with the same key but different content becomes a flagged revision with supersedes set. |
| A bad print arrives: a price jump, a zero price, a crossed quote or inconsistent OHLC values. | The move from the last accepted print exceeds `price_jump_flag_pct`, or the print disagrees with the cross-check vendor or consolidated quote, and no corporate action explains it; or low &gt; high, or bid &gt; ask. | Store with quality suspect and its flags. The state clears after `suspect_confirm_prints` (3) consistent prints or a confirming quote. A suspect price makes `PriceCheck` stale for new entries only and never counts toward `stale_feed_halt_s` or `stale_feed_flatten_s`. Briefly locked or crossed consolidated quotes are flagged, not treated as faults on their own. |
| A split, reverse split or dividend takes effect on an instrument with resting exits. | The `corp_action` revision for the ex-date arrives, and the unadjusted price gaps by the split ratio. | Suppress the jump check for that ratio. Ushko suspends price-level subscriptions on the instrument and sends a review wake so the agent can re-subscribe at adjusted levels. Brokers may adjust or cancel resting stop and limit orders on corporate actions. From 00:00 on `ex_date`, risk stops marking the instrument until reconciliation shows the broker's split-adjusted quantity, which the split observation explains exactly. Risk then adopts it (`adopt_broker`) and rescales Position and Bracket in one transaction before marks resume. It replaces or re-places any exit leg that differs, or closes with `protection_failure` if no stop is live in time. The broker's adjusted position is never read as a mismatch. |
| A held instrument is halted, or announces a merger, spin-off or delisting. | `status.venue` with `venue_state` halted for the instrument, or a `corp_action.merger`, spinoff or delisting observation for an instrument with an open Position. | `PriceCheck` reports `venue_state` halted and risk rejects new intents on it. Broker-held stops cannot execute during a halt and may fill far from the stop price at reopen, so a stop is not a price guarantee. Ushko sends a `risk_notice` wake to the thesis owner for the corporate action. Proposed: risk rejects open and add on instruments with a pending merger or delisting. |
| The final daily bar differs from the preliminary one (late prints, official close). | The end-of-day batch value differs from revision 0. | Write revision 1 with supersedes and `known_at` = batch receipt. Queries made before then still return the preliminary value. |
| The ingest host's clock is skewed. | The sequencer host's time-sync offset exceeds the contract's `max_clock_skew_ms` (1000), or a market price row (`quote.snapshot` or `bar.1m`) arrives with `event_time` later than its `known_at` by more than `max_clock_skew_ms`. An adapter worker host whose offset exceeds the store's `max_worker_skew_ms` (2000) is alert-only, because workers do not assign `known_at`. | The store marks `SourceHealth(market)` down, which makes every `PriceCheck` stale and blocks entries, and alerts. It returns to ok when the offset is within the threshold and the next market price row has `event_time` - `known_at` &lt;= `max_clock_skew_ms`. On Windows hosts, configure the time service for high accuracy or run a dedicated NTP client, and monitor the offset. |
| The primary vendor is down across the board. | Every instrument is stale and the connection errors, while the cross-check vendor is still fresh. | Do not fail over automatically, because that would mix pricing sources. `SourceHealth` goes down, risk halts as the contract requires, and the operator may switch `primary_vendor` through journaled config. |

## Build order

1. Instrument master, identifier mapping and session calendars (holidays and early closes) for a small US equity universe.
2. Daily bar and corporate action batch ingest (unadjusted, consolidated volume), with historical backfill that sets honest `known_at` for replay.
3. Query-time split and dividend adjustment and as-of ADV in the store, with tests showing that a future split never appears in an earlier as-of query.
4. Live streaming adapter (1-minute bars, quote changes, trading status) with heartbeats, reconnect, gap backfill and dedupe.
5. Quality checks, the end-of-day cross-vendor close check, and `SourceHealth` wired to risk's stale-feed halt.
6. Table-driven boundary test for `price_jump_flag_pct`: |price - last accepted price| / last accepted price x 100 &gt; `price_jump_flag_pct` marks the print suspect (test at, below and above).
7. Corporate action handling for held instruments (bracket reconciliation, review and `risk_notice` wakes).
8. Clock-skew monitoring on every ingest host.

## Candidates to evaluate

- **Databento**: Exchange and consolidated feeds; its records carry `ts_event` and `ts_recv` (its capture-server receive time), including in historical data. Verify US equity dataset coverage, whether `ts_recv` can serve as backfill `known_at`, and non-display licensing.
- **Massive (formerly Polygon.io, renamed October 2025)**: Verify consolidated versus single-venue coverage on the chosen plan, websocket gap recovery, corporate action and reference endpoints, and redistribution terms.
- **Alpaca market data**: Its free tier is the IEX single-exchange feed and consolidated SIP data needs a paid subscription. Verify the current tiers and whether data terms depend on holding an Alpaca brokerage account.
- **Broker-provided data (e.g. Interactive Brokers)**: The same source as executions. Verify market data subscription requirements, request pacing, and whether historical bars come adjusted.
- **Tiingo**: Candidate secondary end-of-day source for cross-checks. Verify its adjustment method, volume source and corporate action history.
- **OpenFIGI**: Identifier mapping behind a stable `instrument_id`, avoiding licensed identifiers as keys. Verify coverage and terms of use.
- **exchange_calendars (open-source library)**: Session calendars with holidays and early closes. Verify venue coverage and keep an operator override file for unscheduled closures.

## Open questions

- For US equities, is a single-venue feed good enough for `PriceCheck` and the price band, or is a consolidated feed required?
- Should ushko be able to add instruments to the streamed universe? Today the universe is operator config, and adding to it from ushko would need a path the contract does not have.
- Should risk take prices from the broker's data (the same source as fills) or from an independent vendor (which can catch broker data faults)?
- How are held positions handled through mergers and spin-offs: close before the effective date, or adopt the broker's resulting positions under a new thesis?
- Should replay model ingest delay (`ingested_at` minus `known_at`) instead of assuming it is zero?
