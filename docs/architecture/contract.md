# The shared contract

The names, records and limits every component agrees on. When a component spec disagrees with this file, this file wins.

[← System design overview](../architecture.md)

## Glossary

- **observation**: An immutable fact in the store (a bar, a filing, a fundamentals value, a macro release, a world-event report or event state, or an account event), with source, kind, `event_time` and `known_at`. A correction is a new revision that supersedes the old one; nothing is edited in place.
- **`known_at`**: The earliest time the system could have known a fact: in paper and live, the time the store's single sequencer inserts the row, max(session clock, last assigned `known_at`), so it never goes backwards; vendor first-publish time plus `backfill_known_at_lag_s` for backfilled history. Not the same as `event_time`, which is the time the fact is about (bar close, period end, release time).
- **as-of query**: A store read that returns only observations with `known_at` &lt;= `as_of`, at their latest revision as of that time. `as_of` defaults to the session clock; an agent may ask about an earlier time, never a later one.
- **session clock**: The only time source for every component in a session. Replay: simulated. The store's replay feeder advances it to min(next observation's `known_at`, earliest timer registered by ushko or risk), and holds it while any agent run in the session is pending start or in flight. Each step is acknowledged by ushko (`StepAck`) and by risk's `SimBroker` (`SimStepAck`) before the clock advances. Rows written and timers registered while the clock is held (for example account rows from `submit_intent`, with `known_at` = clock) are released and fired at that same clock as soon as the run barrier clears, before the clock advances. Paper and live: wall clock (UTC). No component reads the system clock directly. In replay, run timeouts (`run_start_timeout_s`, `max_run_s`, `run_kill_grace_s`) are measured on wall time, so a crashed or hung run cannot hold the clock: ushko ends it as timeout, which releases the (`agent_id`, `thesis_id`) lock and the feeder's run barrier. `RunGrant.not_after` is still checked on the session clock.
- **thesis**: One idea on one instrument, from first look to close, identified by `thesis_id`. It plays the role of the ticket in Ushko: subscriptions, wakes, intents, brackets and positions all carry it.
- **subscription**: An agent's standing request to ushko: wake me on this thesis when this condition becomes true. It carries a message to the agent's next run, a reference to its reasoning, an optional safety-net `deadline_at` and an `expires_at`, which is required for agent subscriptions. Ushko also creates system subscriptions (`system_kind` `order_events`, `risk_notice`, `corporate_action`, `event_status`, review and bootstrap). They have no TTL and end when the thesis closes, or for bootstrap when they fire.
- **condition**: A predicate in a closed JSON language (`price_cross`, `pct_move`, `observation_kind`, `position_pnl`, `order_event`, time, `scheduled_event`, combined with all/any), evaluated by plain code on structured fields only. It fires on a false-to-true transition, not while it stays true.
- **coalescing window**: The period in which ushko gathers all triggers for one (`agent_id`, `thesis_id`) into a single wake. It closes after `coalesce_quiet_s` with no new trigger or `coalesce_max_s` after the first trigger, whichever is sooner. `order_event` and `risk_notice` triggers use the shorter `coalesce_max_urgent_s`.
- **wake**: ushko's instruction to start one agent run on one thesis, listing the reason, the coalesced subscriptions and the triggering observation ids. It is the only way an agent run starts. One run is in flight per (`agent_id`, `thesis_id`) at a time.
- **context pack**: The bounded bundle delivered with a wake: the triggers, recent structured observations, fenced untrusted text excerpts, the current position and open brackets, the agent's prior reasoning and message, a read-only risk view, and source health.
- **order intent**: A structured request from an agent to change exposure: instrument, side, size, entry, stop, target, expiry, rationale, and evidence observation ids. It is not an order. Only risk turns an intent into orders.
- **risk decision**: risk's synchronous reply to an intent: accepted, resized (smaller only) or rejected. It lists every check's result and the `limits_version` it used.
- **bracket order**: Entry, stop and target placed as one unit, so exits rest at the broker from the start. Stop and target are one-cancels-other and track the filled quantity. Where the venue has no native brackets, risk emulates them and flattens if exits are not live within `exit_placement_timeout_s`.
- **kill switch**: An automatic move of the risk state toward stricter, by one of three `KillSwitchEvent` actions: `reduce_only` (state `reduce_only`: only risk-reducing intents), halt (state halted: no intents) or `flatten_and_halt` (state flattening: close every position, then halted). Triggers include daily loss, drawdown, stale feed, reconciliation mismatch, broker rejects (including a throttled protect-lane request), broker disconnect, broker authentication failure, local outbox failure, runaway order rate, and the operator. Only an operator clears it, except daily-loss `reduce_only`, which clears at the next `daily_reset_at`.
- **mode**: replay (historical store, simulated clock, simulated broker), paper (live data, simulated or broker-sandbox fills) or live (real orders). The code is the same in all three; only the clock and the broker adapter differ. Every record that can differ by mode carries mode and `session_id`.
- **promotion**: Moving a specific (`agent_id`, `agent_version`) from replay to paper to live after a report built from the journal meets configured gates. It is an operator `config.change` on risk's `agent_registry`. Any change to `agent_version` (prompt, model, tools, parameters) starts again at replay. Demotion moves the version to the mode's `wind_down` list, from which risk accepts only risk-reducing intents.
- **reconciliation**: Comparison of risk's internal orders, positions and cash with the broker's, every `recon_interval_s`, at startup and on reconnect. The broker is the source of truth. Two kinds of difference are adopted automatically (`adopt_broker`, journaled, exits rescaled): missed fills recovered from listFills, and a qty diff that a structured corporate-action observation explains exactly. Five kinds halt trading (`recon_mismatch`) until a journaled operator action adopts them: any other qty diff above `recon_qty_tolerance`, an unknown order, a fill with no matching `client_order_id`, an unexplained cash diff above `recon_cash_tolerance_pct` of equity, and a broker margin-call or liquidation notice. `recon_mismatch` is also raised when a fill shows a position overshoot or sign flip; risk first closes the excess, then halts.
- **idempotency key**: A deterministic key that makes retries safe. Subscriptions dedupe on it in ushko (a different payload is refused with `idempotency_conflict`), wakes in ushko (`start_run`'s first claim per attempt absorbs duplicate deliveries), intents in risk, and orders at the broker (`client_order_id`). A repeated `idempotency_key` with the same payload hash returns the original decision and places nothing; a different payload hash is rejected with `IDEMPOTENCY_CONFLICT` and places nothing.
- **staleness**: A source is stale when the `known_at` of its newest data observation is older than its allowed age while its calendar says data should be flowing. Heartbeats never count as data. Filings, world events, fundamentals and macro, which are normally silent, are judged on adapter or poller liveness (`last_liveness_at`) instead. Stale world events never trip the kill switch; they block only opens and adds that carry an event set (`EVENT_UNCONFIRMED`). Each change of `SourceHealth(events)` is also stored as a `source.health` row, so replay sees the same status. A price is stale as defined by `PriceCheck.stale`. Stale prices block new entries, and prolonged source-level staleness of market triggers the kill switch. Missing data never fires a condition.
- **untrusted text**: Free text from news, filings or social sources, which may contain prompt injection. It reaches agents only as fenced, labelled excerpts. Conditions never evaluate it, and risk never reads agent rationale, so injected text cannot change limits or place orders. World-event fields (type, actors, targets, location, severity) are structured codes that the vendor's machine reading derives from untrusted reports, and they are marked `derived_from_untrusted`. Conditions may match them, so a value counts only once independent publisher groups name it, and risk caps the loss tied to each event.
- **world event**: A real-world occurrence such as a strike, blockade, sanction or supply outage, from the world-events source. Each vendor source record is an `event.report` row, which no condition can match. Deterministic code in the store's ingest layer counts reports into one `event.state` row per event (`fact_key` = (series, `event_id`), an evt_ id): a closed `event_type`, registry codes for actors, targets and location, a severity computed by code, and a status (`reported`, `confirmed`, `disputed`, `retracted`). Its fields are structured but derived from untrusted reports by the vendor's machine reading.
- **confirmation**: The rule that moves a world event to `confirmed`. Each tier-1 or tier-2 publisher group that is not a party has one position, its latest asserted, denied or withdrawn report, and that position counts toward one counted group: its own, a cited outlet's or a cited official's. `confirmations` is the number of counted groups whose position is asserted. The event confirms when at least `min_groups` (3) groups assert, at least 1 of them tier 1, from at least 2 countries, no tier-1 group denies, and all of that has held for `confirm_dwell_s` (600) with `SourceHealth(events)` ok. Every matchable value and severity level needs the same support from the groups that name it. The rule is versioned in `rules_version`.

## Hard limits the risk engine enforces

| Limit | Meaning | Example default |
|---|---|---|
| `base_currency` | Account currency. All exposure, risk-per-trade and P&L limits are measured in it. Until conversion is designed, intents whose `quote_currency` or notional currency differs are rejected (`CURRENCY_NOT_SUPPORTED`). | "USD" |
| `daily_reset_at` | Account-level daily reset time. It resets `start_of_day_equity` and `max_daily_loss_pct` and clears daily-loss `reduce_only`, whatever the instrument mix. | "17:00 America/New_York"; "00:00 UTC" for crypto-only accounts |
| `agent_registry` | Per `agent_id` and mode, two lists of `agent_versions`: cleared (full trading) and `wind_down` (risk-reducing only, used after a demotion). Operator-only, versioned in `limits_version`. From a cleared version risk accepts every action. From a `wind_down` version risk accepts only reduce, close, `cancel_entry` and stop-tightening `modify_exits`, and rejects everything else with `AGENT_NOT_CLEARED`. A version in neither list for the mode is rejected with `AGENT_NOT_CLEARED`. | {} (no agent cleared until configured) |
| `allowed_instruments` | Explicit allow list of `instrument_ids`. An intent for any other instrument is rejected (`INSTRUMENT_NOT_ALLOWED`). Paper and live only. A replay limits file must keep [], because replay step 4 uses the store's as-of universe for `ReplaySessionConfig.universe_rule`. | [] (nothing tradable until configured) |
| `allowed_asset_classes` | Asset classes risk will trade. This is checked before the instrument list (`ASSET_CLASS_NOT_ALLOWED`). option is not allowed until exercise and assignment handling exists; the loader rejects it. | ["equity"] |
| `allow_short` | Whether an open intent with side sell (a short) is permitted (`SHORT_NOT_ALLOWED`). | false |
| `max_position_notional_pct` | Largest notional (quantity x price x multiplier) of one position after the intent, as a percentage of equity. Sizing resizes down to fit. | 10 |
| `max_risk_per_trade_pct` | Loss if the stop fills: quantity x \|entry - stop\| x multiplier + estimated costs, as a percentage of equity. Sizing resizes down to fit. | 1 |
| `max_gross_exposure_pct` | Sum of absolute position notionals plus working entry orders, in `base_currency`, as a percentage of equity; values above 100 permit leverage (`GROSS_EXPOSURE`). Broker margin is checked separately (`INSUFFICIENT_BUYING_POWER`). | 100 |
| `max_net_exposure_pct` | \|sum of signed position notionals plus signed working entry notionals\|, in `base_currency`, x 100 / equity (`NET_EXPOSURE`). Sizing resizes down to fit. | 100 |
| `max_total_open_risk_pct` | Sum over open brackets of `filled_quantity` x \|mark - stop\| x multiplier plus working entries at quantity x \|entry - stop\| x multiplier, plus estimated costs, x 100 / equity (`TOTAL_OPEN_RISK`). The loader requires it to be &lt; `max_drawdown_pct`. | 5 (example, not a recommendation) |
| `max_open_risk_per_event_pct` | Per world event, the loss risk tied to it as a percentage of equity (`EVENT_EXPOSURE`): over the theses whose event set contains it, filled quantity x loss from `avg_entry_price` to stop x multiplier, plus working entries at qty x \|entry - stop\| x multiplier, plus estimated costs, plus each thesis's realized net loss since it recorded the event. Stop-outs and adverse marks do not free it. A thesis's event set is what risk records at each accepted open and add: `RunGrant.event_refs` plus the events of cited `event.state` rows. Sizing resizes down to fit. The loader requires it to be &lt;= `max_total_open_risk_pct`. | 1.5 (example, not a recommendation) |
| `max_open_positions` | Number of instruments with a non-zero position or a working entry (`MAX_OPEN_POSITIONS`). | 10 |
| `one_thesis_per_instrument` | At most one open thesis per instrument per account, so two agents cannot hold opposing views in one position (`THESIS_CONFLICT`). | true |
| `max_daily_loss_pct` | Trips when equity - `start_of_day_equity` &lt;= -(`max_daily_loss_pct` / 100) x `start_of_day_equity`. Reaching it moves risk to `reduce_only` until the next `daily_reset_at`. | 2 |
| `max_drawdown_pct` | Trips when (`high_water_mark` - equity) / `high_water_mark` x 100 &gt;= `max_drawdown_pct`. Reaching it triggers `flatten_and_halt`, which only an operator can clear. | 10 |
| `require_stop` | open and add intents must carry a stop on the protective side of entry, below for buys and above for sells (`STOP_REQUIRED`, `STOP_WRONG_SIDE`). It cannot be disabled in live: the loader refuses a live file with `require_stop` false or `allow_stop_widen` true. | true |
| `max_stop_distance_pct` | \|entry - stop\| / entry x 100 &lt;= `max_stop_distance_pct`. A wider stop is rejected (`STOP_TOO_WIDE`). | 15 |
| `allow_stop_widen` | Whether `modify_exits` may move a stop further from the market. When false, stops can only be tightened (`STOP_WIDEN`). | false |
| `allow_market_entry` | Whether entry type market is accepted. When false, only limit entries pass (`MARKET_ENTRY_NOT_ALLOWED`). Exits and flattens may always use market orders. | false |
| `max_entry_deviation_pct` | Price band for entries: \|`limit_price` - ref\| / ref x 100 &lt;= `max_entry_deviation_pct`, where ref is the latest price from the `PriceCheck` on `store-risk` (`PRICE_BAND`). | 2 |
| `max_price_age_s` | Oldest acceptable `PriceCheck` age for open and add; an older price is rejected as `PRICE_STALE`. The loader requires `max_price_age_s` &gt;= `quote_keepalive_s` + 30, and for bar-only replay sessions (`ReplaySessionConfig.pricing` `bar_only`) &gt;= `bar_only_floor_s` (180). Bar-only replay therefore runs with a replay limits file with `pricing_profile` `bar_only` that meets this floor, and the session is flagged. Paper and live require a quote feed. | 60 |
| `max_intent_age_s` | Largest gap on the session clock between `intent.created_at` and the risk check. An older intent is rejected as `INTENT_TOO_OLD`. | 120 |
| `max_adv_participation_pct` | quantity &lt;= `adv_quantity` x `max_adv_participation_pct` / 100, with `adv_quantity` from `PriceCheck`. Sizing resizes down to fit. Without `adv_quantity` the check records n/a. | 1 |
| `max_orders_per_minute` | New risk-increasing entry orders per minute, account-wide. Intents beyond it are rejected (`ORDER_RATE`). | 10 |
| `order_rate_kill_per_minute` | Normal-lane order submissions per minute (entry legs of open and add, including resends). Protect-lane traffic, as defined by the broker section's lane table (exits, every cancel, every position-reducing order), is excluded. Exceeding it triggers the `order_rate` kill switch (halt). | 30 |
| `max_intents_per_agent_per_hour` | Intents evaluated per `agent_id`. Intents beyond it are rejected as `INTENT_RATE`. | 20 |
| `max_entry_lifetime_d` | Largest `expires_at` - `created_at` for open and add (`ENTRY_LIFETIME_TOO_LONG`). | 5 |
| `max_holding_period_d` | Age from the bracket's first fill at which risk closes that bracket (`close_reason` `max_holding`). | 30 |
| `min_days_to_expiry_for_entry` | For instruments with expiry (the earlier of last trade and first notice), open and add are rejected when fewer days than this remain (`EXPIRY_TOO_CLOSE`). | 10 (example, not a recommendation) |
| `force_close_before_expiry_d` | Days before Instrument.expiry (the earlier of last trade and first notice) at which risk closes positions (`close_reason` `max_holding`). | 3 (example, not a recommendation) |
| `entry_sessions` | `venue_state` values (pre\|open\|post\|continuous) in which new entries are allowed (`VENUE_CLOSED`). Exits are allowed in any session the venue accepts. | ["open"] for equities; ["continuous"] for crypto |
| `stale_feed_halt_s` | Seconds since `SourceHealth(market).last_known_at` (the newest `quote.snapshot` or `bar.1m` row; heartbeats never advance it) while `expected_now` is true, or since the last `SourceHealth`/`PriceCheck` reply if the store is unreachable, before risk moves to halted. Per-instrument age gates only entries, through `PriceCheck`. A `bar_only` replay limits file needs &gt;= 2 x `bar_only_floor_s` (360); for that session the store raises market `stale_after_s` to `bar_only_floor_s` and `down_after_s` to 2 x `bar_only_floor_s`. | 120 |
| `stale_feed_flatten_s` | The same measure as `stale_feed_halt_s` (source level, or since the last `SourceHealth`/`PriceCheck` reply if the store is unreachable), with positions open, before `flatten_and_halt`. Must be &gt; `stale_feed_halt_s`. | 900 |
| `broker_disconnect_halt_s` | How long the broker connection may be lost before risk moves to halted. Reconciliation runs on reconnect. | 60 |
| `max_consecutive_broker_rejects` | Number of consecutive broker order rejections before risk moves to halted. | 3 |
| `recon_qty_tolerance` | Allowed quantity difference between internal and broker positions. A larger diff halts (`recon_mismatch`) unless a structured corporate-action observation explains it exactly, in which case it is adopted (`adopt_broker`). | 0 |

## Records

### Base types

*Written by all.* Shared scalar types and the Scoped mixin used by every record that can differ between replay, paper and live. These are not written by any one node.

```ts
type Ts = string;    // ISO-8601 UTC, ms precision, from the session clock
type Dec = string;   // decimal as string; never a float
type Id = string;
  // prefixed ULID: obs_ sub_ wake_ pack_ run_ qry_ int_ dec_ brk_ ord_ fill_ pos_ kill_ rec_
  // je_ th_ rb_ (replay batch)
  // evt_ (world event) is not a ULID: evt_ + 26 base32 characters of hash(first eligible
  // report's observation_id), so it fits the 64-character code format
type Mode = 'replay' | 'paper' | 'live';
type Side = 'buy' | 'sell';
interface Scoped { mode: Mode; session_id: Id; }
  // session = one continuous harness run in one mode; session_id is minted by the journal in
  // session.started
```

### Instrument

*Written by Point-in-time data store.* Stable, asset-agnostic identity for anything tradable. Tickers change, so every record references `instrument_id` and never a raw symbol.

```ts
interface Instrument {
  instrument_id: Id;               // stable; never a raw ticker
  asset_class: 'equity' | 'etf' | 'crypto' | 'fx' | 'future' | 'option';
  symbol: string;                  // display symbol, valid for [valid_from, valid_to)
  venue: string;
  quote_currency: string;
  multiplier: Dec;                 // 1 for equities; contract size for futures
  tick_size: Dec;
  lot_size: Dec;
  session_calendar: string;        // e.g. exchange calendar id, or '24x7'
  shortable?: boolean;
  expiry?: Ts;                     // futures and options; the earlier of last trade and first notice
  valid_from: Ts;
  valid_to?: Ts;
}
```

### Observation

*Written by Point-in-time data store.* One immutable, point-in-time fact. Written on the ingest edges (`market-store`, `filings-store`, `events-store`, `fundamentals-store`, `macro-store`; `events-store` was added with the world-event source) and, for account events, on the added edge `risk-store`. Streamed to ushko on `store-ushko` and returned to agents on `agents-store`.

```ts
interface Observation {
  observation_id: Id;
  source: 'market' | 'filings' | 'events' | 'fundamentals' | 'macro' | 'account';
  kind: string;
    // e.g. bar.1d, quote.snapshot, filing.8k, news, macro.release, macro.consensus,
    // calendar.earnings, event.state, account.fill, account.position
  instrument_id?: Id;              // absent for market-wide and macro facts
  event_time: Ts;                  // what the fact is about (bar close, period end, release time)
  known_at: Ts;                    // earliest time we could have known it; the as-of filter key
  ingested_at: Ts;                 // when our ingest wrote it
  revision: number;                // 0 = first; restatements increment
  supersedes?: Id;                 // previous revision's observation_id
  payload: Record<string, unknown>;// schema fixed per kind; structured fields only
  text_ref?: string;               // blob key for raw untrusted text (news body, filing text)
  trust: 'structured' | 'untrusted_text';
  vendor: string;
  vendor_ref?: string;
  content_hash: string;            // dedupe across retries and vendors
  mode?: Mode; session_id?: Id;    // set only when source = 'account'
}
// Live/paper: known_at is assigned by the store's sequencer at insert, max(session clock, last
// assigned known_at); the adapter's receipt time is kept as first_received_at for diagnostics.
// Backfill: known_at = vendor first-publish time + backfill_known_at_lag_s.
```

### SourceHealth

*Written by Point-in-time data store.* Freshness of each feed, sent on `store-ushko` and `store-risk`. Used for staleness checks and included in context packs.

```ts
interface SourceHealth {
  source: Observation['source'];
  feed: string;                    // vendor feed name
  last_known_at: Ts;
    // newest known_at of a data observation from this source; adapter or connection heartbeats
    // and successful polls never advance it; for market only quote.snapshot and bar.1m rows
    // count (keep-alive quote.snapshot rows included)
  last_liveness_at: Ts;            // last adapter or connection heartbeat or successful poll
  last_ingested_at: Ts;
  expected_now: boolean;           // calendar says data should be flowing
  status: 'ok' | 'stale' | 'down';
  checked_at: Ts;
}
// status: market and account from last_known_at against stale_after_s and down_after_s;
// filings, events, fundamentals and macro from last_liveness_at, because silence is normal for them;
// for events the store also writes a source.health observation at each status change, and
// replay and the event fold derive SourceHealth(events) from those rows
```

### AsOfQuery

*Written by LLM agents.* A pull request from an agent tool call to the store on `agents-store`. The store never pushes to agents.

```ts
interface AsOfQuery extends Scoped {
  query_id: Id;
  agent_run_id: Id;
  as_of: Ts;                       // defaults to the session clock; later than the clock is refused
  instrument_ids?: Id[];
  kinds?: string[];
  event_time_from?: Ts;
  event_time_to?: Ts;
  include_untrusted_text?: boolean;// excerpts come back fenced and labelled
  limit: number;
}
```

### QueryResult

*Written by Point-in-time data store.* The store's reply on `agents-store`. It contains only rows with `known_at` &lt;= `as_of`, at their latest revision as of that time.

```ts
interface QueryResult extends Scoped {
  query_id: Id;
  as_of: Ts;
  observations: Observation[];
  truncated: boolean;
  served_at: Ts;
}
```

### PriceCheck

*Written by Point-in-time data store.* The latest price and freshness for one instrument, read by risk on `store-risk` for price-band, sizing, exposure and staleness checks. There is one `PriceCheck` definition.

```ts
interface PriceCheck extends Scoped {
  instrument_id: Id;
  as_of: Ts;
  ref: Dec;
    // price risk uses for band, sizing, exposure, marks and flatten reference: mid of bid and
    // ask when price_source is quote, else last
  last?: Dec; last_at?: Ts;
    // last trade from the latest quote.snapshot; for bar_1m, the bar close and bar_end
  bid?: Dec; ask?: Dec;            // present only when usable: not crossed, locked or zero size
  price_observation_id: Id;
  price_known_at: Ts;
  price_event_time: Ts;            // quote: quote_at; trade: last_at; bar_1m: bar_end
  age_ms: number;                  // as_of - price_event_time
  receipt_lag_ms: number;          // price_known_at - price_event_time
  price_source: 'quote' | 'trade' | 'bar_1m';
    // quote: the latest quote.snapshot has usable bid and ask; trade: it has none, so its last
    // and last_at are used; bar_1m: bar.1m close, bar-only replay only
  quality: 'ok' | 'suspect';
  stale: boolean;
    // only while venue_state is pre|open|post|continuous: age_ms > max_price_age_s x 1000 OR
    // market SourceHealth != ok OR quality suspect OR no price (no usable bid and ask and no
    // last)
  venue_state: 'pre' | 'open' | 'post' | 'closed' | 'halted' | 'continuous';
  adv_quantity?: Dec;
    // for max_adv_participation_pct; present only when volume_source is consolidated or
    // single_venue
  adv_lookback_d: number;
  volume_source: 'consolidated' | 'single_venue' | 'none';
}
```

### EvidenceLookup

*Written by Point-in-time data store.* Interface on `store-risk` that backs risk check 8 (evidence). Risk asks whether each evidence id exists and when it became known; the store answers from the point-in-time store. For open and add it also returns, as of `received_at`, the status of each event in the intent's event set: `RunGrant.event_refs` and the events of cited `event.state` rows.

```ts
interface EvidenceLookupRequest extends Scoped {
  intent_id: Id;
  observation_ids: Id[];           // OrderIntent.evidence
  event_ids?: Id[];                // RunGrant.event_refs, for open and add (risk step 8)
  events_as_of?: Ts;               // = received_at; event status is read as of it
  as_of: Ts;
    // = min(intent.created_at, received_at), set by risk; equals created_at whenever created_at
    // <= received_at
}
interface EvidenceLookupResult extends Scoped {
  intent_id: Id;
  found: { observation_id: Id; known_at: Ts; revision: number; source: Observation['source'];
      kind: string; event_id?: Id }[];
    // ids with known_at <= as_of; event_id is set for event.state rows
  missing: Id[];
    // ids not in the store, or not visible to the caller's Scoped (another session's account
    // rows; in replay, ingested_at > dataset_cutoff) -> EVIDENCE_MISSING
  lookahead: Id[];                 // ids that exist with known_at > as_of -> EVIDENCE_LOOKAHEAD
  events?: { event_id: Id; status: 'reported' | 'confirmed' | 'disputed' | 'retracted'
      | 'unknown'; observation_id?: Id; known_at?: Ts }[];
    // one per event_id requested or in found: its latest event.state revision with known_at
    // <= events_as_of, from the reader's series; unknown when there is none (risk treats
    // unknown as not confirmed)
  served_at: Ts;
}
// every requested id appears in exactly one of found, missing, lookahead
```

### RunGrant

*Written by Ushko.* The only run credential. Ushko mints one per run at `start_run` and signs it; store, ushko and risk verify it. The store accepts it as the run token, and ushko's subscription tools and risk's `submit_intent` require it. The store caps queries at the session clock, which replay holds while the run is pending or in flight; the grant carries no separate as-of ceiling.

```ts
interface RunGrant extends Scoped {   // mode, session_id
  agent_run_id: Id;
  wake_id: Id;
  agent_id: Id;
  agent_version: string;
  thesis_id: Id;
  thesis_instrument_id?: Id;       // from ushko's Thesis.instrument_id; absent for scan theses
  event_refs?: Id[];
    // evt_ ids of event.state rows that fired an agent subscription on this thesis, plus
    // Thesis.inherited_event_refs, each within event_ref_window_h (72) of start_run; signed
    // with the rest. Risk adds the events of event.state rows cited as evidence and keys
    // EVENT_UNCONFIRMED (step 8) and EVENT_EXPOSURE (step 12) on the union
  started_at: Ts;
  not_after: Ts;                   // started_at + max_run_s
  key_id: string;                  // ushko signing key id
  sig: string;                     // ushko's signature over the canonical JSON of the other fields
}
// start_run(wake_id, agent_run_id, agent_version) -> { context_pack, run_grant, attempt } | {
// duplicate: true, end_now: true }.
// The claim is per (wake_id, attempt). The first start_run for the current attempt wins when
// delivery.status is pending or delivered
// and no run holds the (agent_id, thesis_id) lock; every other call gets duplicate. After
// end_run with status failed or timeout,
// or a timeout ushko declares, ushko re-opens the wake for the next attempt (delivery.status
// pending, attempts + 1)
// up to wake_max_attempts, then sets dead_letter.
// end_run(agent_run_id, status, end_reason?, reasoning_summary? (<= 1000), next_message? (<= 500))
// Both are called on agents-ushko only by the registered headless runner (mTLS client identity
// per runner host).
```

### Subscription

*Written by Ushko.* An agent's standing request, made on `agents-ushko` and stored by ushko: wake me on this thesis when the condition becomes true. It is the trading equivalent of the Ushko subscribe-then-end-run pattern. Ushko also creates system subscriptions (see `system_kind`).

```ts
interface Subscription extends Scoped {
  subscription_id: Id;
  agent_id: Id;
  thesis_id: Id;
  origin: 'agent' | 'system';      // system = created by ushko; see system_kind
  system_kind?: 'order_events' | 'risk_notice' | 'corporate_action' | 'event_status' | 'review'
      | 'bootstrap';
    // set only when origin = system
  created_by_run_id?: Id;          // absent when origin = system
  idempotency_key: string;
    // hash(agent_id, thesis_id, wake_id, subscribe_seq), computed by ushko with agent_id and
    // wake_id from the RunGrant; a repeat with the same payload returns the existing row; a
    // different payload is refused with idempotency_conflict
  subscribe_seq?: number;
    // agent subscriptions: >= 1 per (agent_id, thesis_id, wake_id), set by the agents harness,
    // continued after the highest used on a retry attempt, part of the payload hash; absent for
    // system
  condition?: Condition;           // required except system_kind review, which is ushko's review timer
  fire_policy: 'once' | 'every';   // once -> 'fired' after the first wake; every -> re-arms after cooldown_s
  cooldown_s: number;
  coalesce_quiet_s?: number;       // overrides the default
  deadline_at?: Ts;                // safety net: wake with reason 'deadline' if nothing fired by then
  expires_at?: Ts;
    // required for agent subscriptions; <= created_at + subscription_max_ttl_d. System
    // subscriptions created by ushko have no TTL and end when the thesis closes, or for
    // bootstrap when they fire.
  message: string;                 // note to the next run, <= 500 chars
  reasoning_ref?: Id;              // journal entry_id holding the reasoning; absent when origin = system
  status: 'active' | 'fired' | 'expired' | 'cancelled' | 'suspended';
    // suspended = paused by ushko (storm control, a split on a price-level leaf,
    // max_consecutive_run_failures) or by the operator; resumed only by the operator, or
    // replaced by a new subscription
  armed_after_seq: number;
    // only stream rows with stream_seq > armed_after_seq count; agent and bootstrap
    // subscriptions: ushko's committed cursor last_seq at creation; system subscriptions
    // created from an account row: that row's stream_seq - 1, so the creating row and later
    // rows at the same known_at are evaluated
  cursor_known_at?: Ts;            // last evaluated known_at; catch-up resumes here
  created_at: Ts; updated_at: Ts;
  version: number;
}
```

### Condition

*Written by Ushko.* The closed JSON condition language that ushko evaluates with plain code, published as one JSON schema. Leaves are type-tagged and combinators use op. It has no LLM and no free-text matching, and it fires on false-to-true transitions.

```ts
type Condition =
  | { op: 'all' | 'any'; of: Condition[] }   // depth <= max_condition_depth
  | { type: 'price_cross'; instrument_id: Id; field: 'last' | 'bid' | 'ask' | 'mid'
      | `close.${string}`; direction: 'above' | 'below'; level: Dec }
    // close.<bar kind>, e.g. close.bar.1d: completed bars only
  | { type: 'pct_move'; instrument_id: Id; field: 'last' | 'mid' | `close.${string}`;
      reference: 'prev_close' | 'at_subscribe' | { price: Dec }; threshold_pct: number;
      direction: 'up' | 'down' | 'either' }  // threshold_pct > 0, a magnitude; the validator rejects <= 0
  | { type: 'observation_kind'; kinds: string[]; instrument_id?: Id; where?: { path: string;
      op: '=' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'contains' | 'exists';
      value?: unknown }[] }  // structured payload fields only; value omitted for exists
      // each whitelisted path has a declared type. = != < <= > >= and in apply only to scalar
      // paths (in: value is a list, true when the field equals one element). contains applies
      // only to array paths (value is one scalar, true when the array has an element equal to
      // it). exists applies to any path. Any other pairing is invalid_condition.
  | { type: 'position_pnl'; thesis_id: Id; metric: 'unrealized_pct' | 'unrealized_amount';
      op: '<=' | '>='; value: Dec }
    // evaluated only on account.position rows for (session_id, thesis_id): unrealized_pct
    // compares snapshot.unrealized_pct, unrealized_amount compares snapshot.unrealized_pnl
    // (base_currency); reads no market rows; value is signed (a loss is negative)
  | { type: 'order_event'; bracket_id: Id; events: ('filled' | 'partially_filled' | 'stop_hit'
      | 'target_hit' | 'closed' | 'cancelled' | 'expired' | 'rejected')[] }
    // matches only AccountEvent.event
  | { type: 'time'; at: Ts }
  | { type: 'scheduled_event'; calendar: 'earnings' | 'macro'; instrument_id?: Id;
      series_id?: string; offset_s: number };
    // earnings requires instrument_id; macro requires series_id and matches macro.calendar rows
    // whose series_ids contains it; fires at each matching event's latest revision's scheduled
    // time + offset_s; cancelled events never fire
// pct_move sign rule: move = (value - ref) / ref x 100; up fires on move >= +threshold_pct,
// down on move <= -threshold_pct, either on |move| >= threshold_pct.
// price_cross and pct_move evaluate only quality ok prices; a suspect row leaves the leaf
// unchanged. position_pnl reads only account.position rows; risk computes unrealized_pnl and
// unrealized_pct only from clean marks; rows written on a fill reuse the last clean mark_price;
// rows written at split adoption use the last clean mark_price multiplied by from / to,
// rescaled with avg_entry_price.
// event.state leaves (agent subscriptions): kinds exactly [event.state], no instrument_id, and
// where names event_type with = or in. On an instrument thesis the leaf also needs status =
// confirmed and at least one of actors contains, targets contains, location_country = or
// regions contains (else invalid_condition, detail event_leaf_floor); codes are checked
// against event.code as of subscribe time (detail unknown_code). Such a leaf pulses at most
// once per (subscription_id, event_id), on the first revision that satisfies its where; the
// pulse is spent whether or not the root fires, so fire_policy every fires at most once per
// distinct event. Events whose latest revision already satisfies the where at subscribe count
// as spent and are returned as already_matched. event.report, event.code and source.health
// are never matchable. Normalization flattens directly nested combinators with the same op
// before the max_condition_depth check, so add_to's any(old, new) does not deepen the
// condition.
```

### Wake

*Written by Ushko.* The single instruction that starts an agent run, sent on `ushko-agents` (delivered as a Multica-style wakeup). It holds every trigger coalesced in one window for one (`agent_id`, `thesis_id`).

```ts
interface Wake extends Scoped {
  wake_id: Id;
  agent_id: Id;
  thesis_id: Id;
  reason: 'condition' | 'deadline' | 'review' | 'order_event' | 'risk_notice' | 'catch_up';
  subscription_ids: Id[];          // all subscriptions coalesced into this wake
  trigger_observation_ids: Id[];   // in known_at order
  first_trigger_at: Ts;
  window_closed_at: Ts;
  late_by_ms: number;
    // ushko's own evaluation delay: max over triggers of (evaluated_at - observation_known_at);
    // 0 unless ushko was down or behind its cursor
  queued_ms: number;               // time the closed window waited on an in-flight run or a hold
  context_pack_id: Id;
  idempotency_key: string;
    // hash(agent_id, thesis_id, sorted trigger_ids); ushko dedupes wakes on it, and start_run's
    // first claim per (wake_id, attempt) absorbs duplicate deliveries
  delivery: {
    status: 'pending' | 'delivered' | 'started' | 'completed' | 'failed' | 'dead_letter';
    attempts: number;
      // current attempt, starting at 1; incremented on each re-delivery and on each re-open
      // after a failed or timeout run; dead_letter after wake_max_attempts; the operator is
      // alerted
    last_attempt_at?: Ts;
    last_error?: string;
  };
  agent_run_id?: Id;               // set when the run starts
  created_at: Ts;
}
```

### ContextPack

*Written by Ushko.* The bounded bundle delivered with a wake, so the agent starts its run with the trigger, recent data, its position and its own earlier reasoning. Journaled by hash.

```ts
interface ContextPack extends Scoped {
  context_pack_id: Id;
  wake_id: Id;
  as_of: Ts;                       // agent queries default to this as_of
  agent_id: Id;
  thesis_id: Id;
  triggers: { subscription_id: Id; condition_summary: string; observation_ids: Id[]; fired_at: Ts }[];
  recent_observations: Observation[];      // structured only, newest first, <= max_pack_observations
  untrusted_excerpts: { observation_id: Id; source: string; kind: string; text: string }[];
    // fenced, labelled untrusted, each <= max_untrusted_excerpt_chars
  position?: PositionView;         // from the latest account.position observation
  open_brackets: Bracket[];
  prior_reasoning: { reasoning_ref: Id; summary: string; message: string };
  risk_view: { risk_state: RiskState['state']; remaining_daily_loss: Dec;
      remaining_gross_exposure: Dec; limits_version: string };
    // read-only; copied from the latest account.risk_state, nothing derived
  source_health: SourceHealth[];
  pack_hash: string;               // sha256 of canonical JSON
}
```

### AgentRun

*Written by LLM agents.* A record of one LLM run, written on `agents-journal`: what woke it, what it queried, and what it subscribed to or intended.

```ts
interface AgentRun extends Scoped {
  agent_run_id: Id;
  agent_id: Id;
  agent_version: string;           // hash of prompt, model, tools, parameters
  thesis_id: Id;
  wake_id: Id;
  context_pack_id: Id;
  query_ids: Id[];
  subscription_ids: Id[];          // created or cancelled in this run
  intent_ids: Id[];
  reasoning_summary: string;
  status: 'completed' | 'failed' | 'timeout';
  started_at: Ts; ended_at: Ts;
}
```

### OrderIntent

*Written by LLM agents.* The only way an agent asks to change exposure, sent on `agents-risk`. It is a request, never an order. Agents hold no broker credentials or broker ids.

```ts
interface OrderIntent extends Scoped {
  intent_id: Id;
  idempotency_key: string;         // hash(agent_id, thesis_id, wake_id, intent_seq); risk recomputes it
  intent_seq: number;
    // >= 1 per (agent_id, thesis_id, wake_id); set by the harness; continues after the highest
    // used on a wake retry; part of the payload hash
  schema_version: '1';
  agent_id: Id; agent_version: string;
  thesis_id: Id; agent_run_id: Id; wake_id: Id;
  action: 'open' | 'add' | 'reduce' | 'close' | 'cancel_entry' | 'modify_exits';
  instrument_id: Id;
  side: Side;                      // for open: buy = long, sell = short
  size: { quantity: Dec } | { notional: Dec; currency: string };
  entry: { type: 'market' } | { type: 'limit'; limit_price: Dec };
  stop?: { price: Dec };           // required for open and add
  target?: { price: Dec };         // required for open and add
  expires_at: Ts;
    // an unfilled entry is cancelled at this time; for open and add, <= created_at +
    // max_entry_lifetime_d (ENTRY_LIFETIME_TOO_LONG); risk chooses the entry TIF (GTD at
    // expires_at, or day capped at the session close) and exit legs are always GTC
  bracket_id?: Id;                 // required for reduce, close, cancel_entry, modify_exits
  rationale: string;               // <= 2000 chars; journaled, never parsed by risk
  evidence: Id[];
    // observation_ids, >= 1, each with known_at <= min(created_at, received_at), checked by
    // risk through EvidenceLookup
  created_at: Ts;
}
```

### RiskDecision

*Written by Risk and execution.* risk's synchronous verdict on one intent, returned on `risk-agents` and journaled. A repeated `idempotency_key` with the same payload hash returns the original decision and places nothing; a different payload hash is rejected with `IDEMPOTENCY_CONFLICT` and places nothing. `RejectCode` is the one enum, equal to exactly what risk emits.

```ts
type RejectCode = 'SCHEMA_INVALID' | 'RUN_NOT_ACTIVE' | 'AGENT_NOT_CLEARED'
    | 'IDEMPOTENCY_CONFLICT' | 'STATE_HALTED' | 'STATE_REDUCE_ONLY' | 'JOURNAL_UNAVAILABLE'
    | 'BROKER_UNAVAILABLE' | 'INSTRUMENT_NOT_ALLOWED' | 'ASSET_CLASS_NOT_ALLOWED'
    | 'CURRENCY_NOT_SUPPORTED' | 'SHORT_NOT_ALLOWED' | 'THESIS_INSTRUMENT_MISMATCH'
    | 'BRACKET_NOT_FOUND' | 'SIDE_MISMATCH' | 'VENUE_CLOSED' | 'EXPIRY_TOO_CLOSE'
    | 'PRICE_STALE' | 'CLOCK_SKEW' | 'INTENT_FUTURE_DATED' | 'INTENT_TOO_OLD'
    | 'ENTRY_LIFETIME_TOO_LONG' | 'EVIDENCE_MISSING' | 'EVIDENCE_LOOKAHEAD'
    | 'MARKET_ENTRY_NOT_ALLOWED' | 'PRICE_BAND' | 'TICK_INVALID' | 'STOP_REQUIRED'
    | 'STOP_WRONG_SIDE' | 'STOP_TOO_WIDE' | 'STOP_WIDEN' | 'SIZE_BELOW_MIN'
    | 'INSUFFICIENT_BUYING_POWER' | 'GROSS_EXPOSURE' | 'NET_EXPOSURE' | 'TOTAL_OPEN_RISK'
    | 'MAX_OPEN_POSITIONS' | 'THESIS_CONFLICT' | 'INTENT_RATE' | 'ORDER_RATE'
    | 'EVENT_UNCONFIRMED' | 'EVENT_EXPOSURE';
interface RiskDecision extends Scoped {
  decision_id: Id;
  intent_id: Id;
  idempotency_key: string;
  outcome: 'accepted' | 'resized' | 'rejected';
  reject_codes: RejectCode[];
  checks: { limit: string; result: 'pass' | 'fail' | 'resized'; observed: string; limit_value: string }[];
  approved?: { quantity: Dec; entry: OrderIntent['entry']; stop: Dec; target: Dec;
      expires_at?: Ts; entry_tif?: 'gtd' | 'day' };
    // expires_at and entry_tif are set for open and add: the effective entry expiry (capped at
    // the session close when GTD is unsupported) and the TIF risk chose
  bracket_id?: Id;
  price_observation_id?: Id;
    // present whenever the decision used a PriceCheck; absent for rejections at steps 1-3b,
    // cancel_entry, and modify_exits without a stop change
  event_checks?: { event_id: Id; status: string; observation_id?: Id }[];
    // open and add with an event set: each event's status as risk read it
  events_health?: 'ok' | 'stale' | 'down';   // SourceHealth(events) status used
  thesis_event_set?: Id[];         // the thesis's event set after this decision
  limits_version: string;
  decided_at: Ts;
}
// get_decision(run_grant, intent_seq) -> { decision: RiskDecision } | { not_found: true }:
// read-only, called only by the agents harness on agents-risk.
// It returns the decision for hash(run_grant.agent_id, run_grant.thesis_id, run_grant.wake_id,
// intent_seq). not_found retires that key
// (journaled as intent.retired), so a later intent with it is rejected with RUN_NOT_ACTIVE and
// places nothing.
```

### Bracket

*Written by Risk and execution.* Entry, stop and target managed as one unit, so exits rest at the broker from the moment the entry fills. It is the unit of the order state machine.

```ts
type BracketState = 'pending' | 'submitted' | 'working' | 'open' | 'closing' | 'closed'
    | 'cancelled' | 'rejected' | 'reconciling';
interface Bracket extends Scoped {
  bracket_id: Id; intent_id: Id; thesis_id: Id; instrument_id: Id;
  side: Side;
  quantity: Dec; filled_quantity: Dec;
  stop_price: Dec; target_price: Dec;
  entry_order_id: Id; stop_order_id?: Id; target_order_id?: Id;
  native: boolean;                 // broker-native bracket vs emulated by risk
  state: BracketState;
  close_reason?: 'stop' | 'target' | 'agent_close' | 'max_holding' | 'kill_switch' | 'expired'
      | 'protection_failure';
    // max_holding also covers force_close_before_expiry_d; protection_failure: closed because
    // exits could not be kept live (not live within exit_placement_timeout_s, stop rejected,
    // stop change not live, or a vanished exit that could not be re-placed); stop is used only
    // when the stop leg itself fills
  holding_deadline?: Ts;           // this bracket's first fill + max_holding_period_d
  created_at: Ts; updated_at: Ts; version: number;
}
// pending -> submitted -> working -> open (first fill) -> closing -> closed
// working -> cancelled (no fill by expires_at) | rejected (broker refused entry)
// any -> reconciling (broker state unknown) -> state after reconciliation
// Partial entry at expires_at: cancel the remainder; bracket stays open for filled_quantity.
// Emulated: place OCO exits on entry fill; if not live within exit_placement_timeout_s, flatten.
```

### Order

*Written by Risk and execution.* One broker order (a bracket leg, a close or a flatten) sent on `risk-broker`. `client_order_id` makes broker submissions idempotent.

```ts
interface Order extends Scoped {
  order_id: Id;
  client_order_id: string;         // hash(bracket_id, leg, attempt); the broker dedupes on it
  broker_order_id?: string;
  bracket_id: Id;
  leg: 'entry' | 'stop' | 'target' | 'close' | 'flatten';
  instrument_id: Id; side: Side;
  type: 'market' | 'limit' | 'stop' | 'stop_limit';
  quantity: Dec; limit_price?: Dec; stop_price?: Dec;
  tif: 'day' | 'gtc' | 'gtd' | 'ioc';
  expire_at?: Ts;                  // required when tif = 'gtd'
  oco_group?: string;              // shared by stop and target
  status: 'new' | 'submitted' | 'accepted' | 'partially_filled' | 'filled' | 'pending_cancel'
      | 'cancelled' | 'rejected' | 'expired' | 'unknown';
  filled_quantity: Dec; avg_fill_price?: Dec;
  reject_reason?: string;
  submitted_at?: Ts; updated_at: Ts;
}
```

### Fill

*Written by Risk and execution.* One execution reported by the broker (or the simulator in replay and simulated paper) on `broker-risk`, normalised by risk.

```ts
interface Fill extends Scoped {
  fill_id: Id; broker_fill_id: string; order_id: Id; bracket_id: Id;
  instrument_id: Id; side: Side;
  quantity: Dec; price: Dec;
  fee: Dec; fee_currency: string;
  liquidity?: 'maker' | 'taker';
  executed_at: Ts;                 // broker or simulator time
  received_at: Ts;
  simulated: boolean;              // true in replay and simulated paper
}
```

### Position

*Written by Risk and execution.* risk's view of exposure in one instrument, attributed to one thesis and reconciled against the broker, which is the source of truth.

```ts
interface Position extends Scoped {
  position_id: Id;
  account_ref: string;             // opaque; never credentials
  instrument_id: Id; thesis_id: Id;
  quantity: Dec;                   // signed; negative = short
  avg_entry_price: Dec;
  realized_pnl: Dec; unrealized_pnl: Dec; // in base_currency
  unrealized_pct: number;  // a percentage: unrealized_pnl x 100 / (|quantity| x avg_entry_price x multiplier)
  mark_price: Dec; mark_observation_id: Id;
  open_bracket_ids: Id[];
  opened_at: Ts; updated_at: Ts; last_reconciled_at: Ts;
}
```

### Account views

*Written by Risk and execution.* Redacted shapes for every snapshot that leaves risk on `risk-store` and for context packs. Broker ids and `account_ref` stay in risk and the journal.

```ts
type OrderView = Omit<Order, 'broker_order_id'>;
type FillView = Omit<Fill, 'broker_fill_id'>;
type PositionView = Omit<Position, 'account_ref'>;
```

### RiskState

*Written by Risk and execution.* Account-wide trading state and the figures the limits are measured against, all in `base_currency`. It changes automatically only toward stricter. Risk writes it as `account.risk_state`, and ushko copies `remaining_daily_loss`, `remaining_gross_exposure` and `limits_version` into `ContextPack.risk_view` without deriving anything.

```ts
interface RiskState extends Scoped {
  state: 'normal' | 'reduce_only' | 'halted' | 'flattening';
  base_currency: string;           // every amount below is in this currency
  equity: Dec; start_of_day_equity: Dec; high_water_mark: Dec;
  daily_pnl: Dec;
  drawdown_pct: number;            // percentage (2 = 2%): (high_water_mark - equity) / high_water_mark x 100
  gross_exposure: Dec; net_exposure: Dec;
  remaining_daily_loss: Dec;
  remaining_gross_exposure: Dec;
  limits_version: string;
  reason?: string;
  changed_at: Ts;
  changed_by: 'auto' | 'operator';
}
```

### KillSwitchEvent

*Written by Risk and execution.* Records why and how risk tightened its state, and who cleared it. Clearing is a journaled operator action on the system, not a trade approval.

```ts
interface KillSwitchEvent extends Scoped {
  kill_id: Id;
  trigger: 'daily_loss' | 'drawdown' | 'stale_feed' | 'recon_mismatch' | 'broker_rejects'
      | 'broker_disconnect' | 'broker_auth' | 'outbox_failure' | 'order_rate' | 'manual';
  action: 'reduce_only' | 'halt' | 'flatten_and_halt';
  details: Record<string, unknown>;
  at: Ts;
  cleared_at?: Ts;
  cleared_by?: string;             // operator id
}
```

### AccountEvent

*Written by Risk and execution.* Payload of an Observation with source 'account', written by risk over the added edge `risk-store`. This is how ushko sees fills, stop hits, positions and risk state (for `order_event` and `position_pnl` conditions and the context pack) and how agents can query them. Risk sets event when it writes the row; `order_event` matches only on event.

```ts
interface AccountEvent extends Scoped {
  kind: 'account.order' | 'account.fill' | 'account.bracket' | 'account.position' | 'account.risk_state';
  event?: 'filled' | 'partially_filled' | 'stop_hit' | 'target_hit' | 'closed' | 'cancelled'
      | 'expired' | 'rejected';  // set by risk when it writes the row
  state_change?: { from: RiskState['state']; to: RiskState['state'] };
    // account.risk_state rows only: set by risk on the row written at a state change; absent on
    // heartbeat rows
  ref_id: Id;                      // order_id, fill_id, bracket_id, position_id
  thesis_id?: Id;
  agent_id?: Id;
    // set by risk on account.order, account.fill, account.bracket and account.position rows
    // from the originating intent's agent_id; absent on account.risk_state
  bracket_id?: Id; instrument_id?: Id;
  event_set?: Id[];
    // account.bracket rows: the thesis's event set as risk recorded it; ushko sets the
    // event_status refs from it
  snapshot: OrderView | FillView | Bracket | PositionView | RiskState;
    // never contains broker_order_id, broker_fill_id or account_ref
  at: Ts;
}
// event mapping: entry-leg Order partially_filled -> partially_filled; entry-leg Order filled -> filled;
// Bracket closed + close_reason stop -> stop_hit; closed + target -> target_hit; closed +
// agent_close|max_holding|kill_switch|protection_failure -> closed;
// Bracket cancelled + close_reason expired -> expired; cancelled otherwise -> cancelled;
// Bracket rejected -> rejected. Other rows carry no event.
```

### Reconciliation

*Written by Risk and execution.* The result of comparing internal state with the broker every `recon_interval_s`, at startup and on reconnect.

```ts
interface Reconciliation extends Scoped {
  recon_id: Id;
  at: Ts;
  diffs: { instrument_id?: Id; kind: 'qty' | 'unknown_order' | 'missing_order' | 'cash';
      internal: string; broker: string }[];
  status: 'ok' | 'mismatch';
  action: 'none' | 'adopt_broker' | 'halt';
    // adopt_broker: missed fills recovered from listFills, and qty diffs that a structured
    // corporate-action observation explains exactly (exits rescaled); halt (recon_mismatch):
    // any other qty diff above recon_qty_tolerance, unknown_order (including a fill with no
    // matching client_order_id), an unexplained cash diff above recon_cash_tolerance_pct of
    // equity, or a broker margin_call or liquidation notice
}
```

### RiskLimits

*Written by Risk and execution.* Pointer. The full `RiskLimits` schema (risk-limits.yaml) and its loader rules are defined once, in the risk section. HARD LIMITS below lists the hard limits with their example defaults, and risk's file uses exactly these names and values. `limits_version` (content hash) is stamped on every `RiskDecision`. Every *_pct value is a percentage (2 = 2%).

```ts
// Defined once in the risk section: risk-limits.yaml (RiskLimits) and its loader rules.
// Every key in HARD LIMITS appears there with the same name and example value.
interface RiskLimits {
  limits_version: string;                 // content hash
  mode: Mode;                             // the file's mode; one file per session, chosen by
                                          // ReplaySessionConfig.limits_version in replay
  pricing_profile?: 'quotes' | 'bar_only'; // replay only; must equal ReplaySessionConfig.pricing
  // all other keys: see the risk section
}
```

### JournalEntry

*Written by Journal and replay.* An append-only, hash-chained record of every input, decision, order and fill, received on `ushko-journal`, `agents-journal` and `risk-journal`. Promotion reports and audits are built from it.

```ts
type JournalEntryType =
  | 'subscription.created' | 'subscription.updated' | 'subscription.fired'
      | 'subscription.expired' | 'subscription.cancelled' | 'subscription.suspended'
  | 'wake.created' | 'wake.delivery' | 'context_pack' | 'ushko.cursor'
  | 'agent_run.started' | 'agent_run.ended' | 'llm_call'
  | 'tool_call.query' | 'tool_call.subscribe' | 'tool_call.cancel' | 'tool_call.submit_intent' | 'reasoning'
  | 'intent.received' | 'intent.retired' | 'risk_decision'
  | 'order.pending_send' | 'order.sent' | 'order.update' | 'order.not_sent'
  | 'bracket' | 'fill' | 'position' | 'position.mark' | 'risk_state' | 'kill_switch' | 'reconciliation'
  | 'config.change' | 'operator.action' | 'session.started' | 'session.ended'
  | 'journal.gap' | 'journal.chain_break' | 'journal.clock_offset' | 'journal.anchor'
      | 'journal.rejected_entry'
  | 'report' | 'gate_result';
interface JournalEntry extends Scoped {
  entry_id: Id;
  seq: number;                     // monotonic and gap-free per session, assigned by journal
  producer: 'ushko' | 'agents' | 'risk' | 'journal';
  type: JournalEntryType;
  ref_id: Id;
  record: unknown;                 // full immutable snapshot
  correlation_id: Id;              // thesis_id, or session_id for account-wide events
  causation_id?: Id;               // wake -> run -> intent -> decision -> order -> fill
  clock_at: Ts;                    // session clock
  recorded_at: Ts;                 // wall clock
  prev_hash: string;               // hash of the entry at seq - 1; 64 zeros at seq 0
  hash: string;
    // sha256(JCS(entry without hash)) under RFC 8785; prev_hash is a field inside the entry and
    // is covered
}
// Write-ahead: risk fsyncs each decision and order to its local outbox before sending it.
// Risk-increasing entry orders are sent only after the journal acks their order.pending_send;
// risk-reducing actions are sent after the local fsync. If the journal is unavailable, risk
// rejects new intents; resting exits and protective actions are unaffected.
// Exception: after an outbox_failure (halt), risk still sends every protect-lane action in the
// broker lane table (cancels of working entries, exit placement and resize, protection_failure
// closes, the overshoot close, max_holding and force_close_before_expiry closes, and flatten);
// agent-initiated close and reduce are not sent, because all intents are rejected. It sends
// them without the local fsync, each after a direct journal append that it waits on for at most
// journal_ack_timeout_ms, and startup reconciliation recovers them by client_order_id.
```
