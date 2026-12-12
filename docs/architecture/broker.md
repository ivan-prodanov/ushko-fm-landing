# Broker: brokerage or exchange API

**Outside system** · Executes orders, holds positions and keeps exits resting outside the harness.

The broker is the outside brokerage or exchange that executes orders and holds the real positions and cash. It is the source of truth for fills. Only risk talks to it (edges `risk-broker` and `broker-risk`), and only risk holds the credentials. Every call goes through one `BrokerAdapter` interface. Replay uses a simulator inside the risk process, paper uses the broker's paper or sandbox account (or the simulator on live data), and live uses a dedicated real account. Stops rest at the broker as GTC orders from the moment of entry, so exits keep working while the harness is down. The account is also locked down at the broker, as a second layer behind the risk engine.

[← System design overview](../architecture.md)

## Responsibilities

- Execute risk's submit, cancel and cancel/replace requests, deduplicating on `client_order_id`, so a retried request never creates a second order. A live venue that cannot dedupe on a client id is not eligible.
- Hold the stop and the target as resting GTC exit orders: a native bracket or OCO where the venue offers one, or separate orders placed by risk on the entry fill. A position then stays protected while the harness, its host or its network is down.
- Report every order status change and fill to risk on a stream. Risk turns these into Order, Fill and Position records, journals them, and writes account Observations on `risk-store`, which is how ushko sees fills and stop hits.
- Provide queryable history (an order by `client_order_id`, open orders, fills since a time) so risk can recover anything the stream dropped.
- Serve positions, balances, buying power and margin. Risk reconciles these every `recon_interval_s`, at startup and on reconnect, and takes equity for its percentage limits from them.
- Publish session calendars and instrument tradability (halted, shortable, borrow available, fractionable). Risk cross-checks them before it accepts an entry.
- Offer a paper or sandbox account on the same API where one exists, so paper mode runs the same adapter code as live. Only the credentials and base URL change.
- Enforce the account-level protections the operator sets at the broker: no withdrawals by API key, unused products off, an IP allow list, and order caps. They hold even if harness code is wrong.

## Inputs

| From | What |
|---|---|
| [Risk and execution](risk.md) | Order submit, keyed by `client_order_id = hash(bracket_id, leg, attempt)`. It is either an entry with attached GTC stop and target legs (native bracket) or a single leg (emulated exit, close, flatten). |
| [Risk and execution](risk.md) | Cancel and cancel/replace requests, sent for `cancel_entry`, `modify_exits`, a backstop cancel of an entry still working after `expires_at` (entries are GTD or day), exit shrinking or cancelling before an agent reduce or close, exit resizing after partial fills, and kill-switch actions. A halt cancels entry legs only; a flatten cancels exit legs only for the position it is closing. |
| [Risk and execution](risk.md) | Read queries: an order by `client_order_id`, open orders, fills since a time (with an overlap window), positions, balances, calendar, tradability, a broker-side quote used only as a flatten reference, and whatever account settings the vendor exposes. |

## Outputs

| To | What |
|---|---|
| [Risk and execution](risk.md) | Order acks and status updates (accepted, `partially_filled`, filled, cancelled, rejected with reason, expired) with `broker_order_id`, normalized into Order records. `broker_order_id` stays in risk and the journal. It is removed from the account Observations that agents can query. |
| [Risk and execution](risk.md) | Fills (`broker_fill_id`, quantity, price, fee, `fee_currency`, `executed_at`). Risk normalizes them into Fill and Position records, then writes `account.fill` and `account.position` Observations on `risk-store`. |
| [Risk and execution](risk.md) | Positions, balances, buying power and margin, used for Reconciliation and for `RiskState` equity. |
| [Risk and execution](risk.md) | Session calendar, instrument tradability, and venue notices (maintenance, halt, resume, margin call, liquidation, corporate action). Notices are hints that trigger checks; they are not trusted as market data. |
| [Risk and execution](risk.md) | Connection health (heartbeats, disconnects, broker clock time). This drives the `broker_disconnect` kill-switch trigger and the clock-skew check. |

## Carried over from Ushko

- Stored-cursor catch-up: Ushko resumes from stored baselines after downtime. Risk likewise resumes from a stored fills cursor with an overlap window and pulls everything since, so a restart never loses a fill.
- Push with a polling backstop: Ushko polls slow systems. Here the broker stream is primary, and periodic queries catch what it silently drops.
- A safety net armed in advance: Ushko pre-arms a deadline wakeup. Here GTC stop and target rest at the broker before they are needed, and the protection check re-arms them if they vanish.
- Idempotent outbound actions: like Ushko's wakes, every order carries a deterministic `client_order_id`, so retries are safe.

## Design decisions

1. Risk talks to the broker only through one `BrokerAdapter` interface with three implementations: sim (replay, and optionally paper), broker paper or sandbox (paper), and live.

   *Why:* The contract requires the same code in every mode. A shared interface plus one conformance suite is what makes paper results carry over to live.

2. This section holds the only definitions of `BrokerAdapter`, `BrokerCapabilities`, `BrokerEvent` and `BrokerRejectCode`. Risk is the only caller. The sim adapter (risk's `SimBroker` in replay), the paper adapter and the live adapter all implement this interface.

   *Why:* A second copy of these types in risk would drift from this one. With one definition, risk uses the same names and one conformance suite covers every adapter.

3. The replay simulator runs inside the risk process behind the adapter. It reads prices through the store's as-of interface on the existing `store-risk` edge, so no new edge is needed. It applies the contract's FILL RULE: an order that results from an agent intent fills only against bars or quotes whose interval starts at or after `intent.created_at + replay_run_latency_s`; an order risk originates itself only against intervals starting at or after its submit time; limits fill on trade-through; a gapped stop fills at the first price beyond the stop; a bar spanning both stop and target fills the stop first; fill qty &lt;= bar volume x `sim_max_bar_participation_pct` / 100 (default 10); `sim_slippage_bps` adverse. There are no fills while the venue is halted or closed. `replay_run_latency_s` applies only in replay. In paper with the simulator on live data, and in the shadow beside paper and live orders, every order fills only against quotes or bars whose interval starts at or after its own submit time. The other FILL RULE terms are unchanged.

   *Why:* Filling against the bar that was current when the order was placed is look-ahead. Filling gapped stops at the stop price understates losses. Both make replay results look better than paper or live.

4. Use native bracket or OCO orders where the venue offers them with GTC exit legs, and record `native` on the Bracket. Submit the entry GTD at `expires_at` where supported. Otherwise cap `expires_at` at the current session close and submit a day entry; if `exit_tif_follows_parent` would then give day exits, use separate on-fill GTC exits instead of the native bracket. Where no native bracket exists, use separate orders: risk places the exits on the entry fill and flattens if they are not live within `exit_placement_timeout_s`. Exit legs are always GTC.

   *Why:* A day-TIF exit expires at the close and leaves the position unprotected overnight, which defeats the reason for broker-held exits.

5. The stop leg is a stop (market) order by default, not a stop-limit, where the venue allows it. Stop-limit is used only where the venue offers nothing else, with its limit price risk's `stop_limit_offset_pct` (2) beyond the trigger, and Bracket then records that the exit may not fill.

   *Why:* A stop-limit can be skipped in a gap and leave the full position open. A stop market fills, but possibly well beyond the stop, so realized loss can exceed `max_risk_per_trade_pct`. That gap risk is accepted and measured.

6. Every protection check runs per position: an open position must have a live stop at the broker whose quantity equals the position quantity. It runs on every fill, every `order_update` for an exit leg, and every reconciliation.

   *Why:* Exits can disappear without any action by risk. Brokers cancel or adjust orders on corporate actions, GTC orders expire, and child legs get rejected. A missing stop must be found within seconds, not at the next agent review.

7. Kill-switch actions use leg-aware cancels. `reduce_only` and halt cancel working entry legs and leave exits resting. `flatten_and_halt`, per position, cancels the exit legs, waits for confirmation, sizes the flatten from the broker-confirmed remaining quantity, then submits it. Agent close and reduce follow the same order: close cancels the exit legs, confirms, and closes the broker-confirmed remaining quantity; reduce first shrinks the exit legs to the remaining position (atomic replace where available, otherwise cancel, confirm and re-place) and only then sends the reduce order.

   *Why:* Cancelling everything on halt would strip protection from open positions. Submitting a flatten, close or reduce while full-size exits still rest often fails because the shares are held by those exits, or it risks a double sell if an exit fills at the same moment. Shrinking or cancelling exits first means `BROKER_QTY_HELD` and double sells cannot happen.

8. A flatten is a market order whenever the venue accepts one in the current session. Otherwise it is a marketable limit at the reference ± `flatten_limit_offset_pct` (1), where the reference is `PriceCheck.ref` if not stale, else `getQuote` from the broker, repriced every `flatten_reprice_s` until filled. If neither reference exists, risk keeps the stop resting, sends no limit, and alerts the operator. The flatten is queued only when the venue is closed, with the stop resting until the next open.

   *Why:* Many equity venues accept only limit orders in extended hours. A flatten that the broker rejects is worse than one that fills a little away from the mark.

9. The event stream is the main path for status and fills; queries are the backstop. Risk stores a fills cursor and queries fills from `cursor - fills_lookback_s`, plus open orders, on reconnect and every `recon_interval_s`. It dedupes on `broker_fill_id`. Where the vendor gives no fill id, the adapter derives it as `hash(broker_order_id, cumulative filled_quantity)`.

   *Why:* Streams drop messages without notice, and fills can be reported after their `executed_at`. With an overlapping catch-up from a stored cursor, as Ushko catches up from stored baselines, a missed message only delays a fill and never loses it.

10. The adapter uses at most `broker_rate_budget_pct` of the vendor's documented request limit. This lane table is the only definition of lanes. Protect lane (never queued behind normal; excluded from `order_rate_kill_per_minute`; a throttled protect request halts at once with trigger `broker_rejects`, `details.kind` `protect_lane_throttled`): (1) exit placement: an OCO pair or separate stop and target placed on an entry fill, and re-placement of a vanished or rejected exit leg; (2) exit resize and replace: after partial fills, before an agent reduce, stop or target changes from `modify_exits`, rescale after a split adoption, and the refresh before GTC expiry; (3) every cancel: `cancel_entry`, working-entry cancels on a state change out of normal, the entry backstop cancel after `expires_at`, and exit-leg cancels before a close, reduce or flatten; (4) every position-reducing order: agent close and reduce orders, `max_holding` and `force_close_before_expiry` closes, the overshoot close, `protection_failure` closes, and flatten orders and their reprices; (5) `getQuote` for a flatten reference. Normal lane (rate-budgeted behind protect; its order submissions are what `order_rate_kill_per_minute` counts): entry submissions for open and add, native brackets included, and their resends under the unknown-order rule; and read queries (getOrder, listOpenOrders, listFills, listPositions, getBalances, getCalendar, getTradability, readAccountSettings).

   *Why:* A protective action must never wait behind a throttle. Counting only entry submissions for the kill switch makes `order_rate` a backstop against entry resend loops.

11. Asset-class differences are data in `BrokerCapabilities.per_asset_class` and Instrument, not vendor branches inside risk.

   *Why:* US equities have exchange sessions, halts, T+1 settlement and locate-and-borrow for shorts, and stops may not trigger outside regular hours. Crypto is 24/7 with venue maintenance and often no native brackets. FX is 24/5 with a weekend gap and broker-set leverage. Futures add session breaks, expiry and roll, exchange margin and the multiplier.

12. Broker prices never bypass the store, with one exception: `getQuote`, used only as a flatten reference when the `PriceCheck` is stale, and journaled with the flatten. If the broker vendor also supplies market data, that data enters through the market node. Each day risk checks the broker calendar against `Instrument.session_calendar` and blocks entries on any venue where they disagree, reported as a `calendar_mismatch` entry block until a later check agrees. Risk rejects open and add there with `VENUE_CLOSED`.

   *Why:* One as-of path for every price keeps freshness checks and replay honest; the single exception exists so a flatten is never blocked by a stale feed, and journaling it keeps it auditable. A calendar mismatch (a holiday or an early close) is cheaper to catch before an order than after.

13. Paper and live use separate accounts. The live account is used only by the harness and is locked down at the broker: trade-only API keys; withdrawals disabled or locked to an allow list; options, margin, shorting and unused asset classes off unless the limits need them; an IP allow list; and broker-side order caps set looser than harness limits, so the harness trips first.

   *Why:* If risk code has a bug or the host is compromised, the broker still bounds the damage. Manual trades in the account would also break reconciliation and halt the harness.

## Interfaces

### BrokerAdapter

*api*

```ts
interface BrokerAdapter {                 // sim, paper, live; owned by risk only
  capabilities(): BrokerCapabilities
  connect(): Promise<void>                // credentials from risk's secret store
  health(): { connected: boolean; last_event_at: Ts; last_heartbeat_at: Ts;
      clock_skew_ms: number; entry_blocks: { reason: 'maintenance' | 'calendar_mismatch';
      venue?: string; from: Ts; until?: Ts }[] }
  submit(req: { order: Order; exits?: { stop: Order; target: Order } } | { oco: { stop: Order;
      target: Order } }, lane: Lane): Promise<Ack>
    // exits: native bracket, only if per_asset_class.<class>.native_bracket; oco: OCO exit pair
    // placed on the entry fill, only if per_asset_class.<class>.native_oco; a standalone exit
    // order or OCO pair uses lane protect; an entry, with or without native exits, uses lane
    // normal
  cancel(client_order_id: string, lane: Lane): Promise<Ack>
  cancelWhere(f: { legs: Order['leg'][]; instrument_id?: string }): Promise<Ack[]>
    // halt: ['entry']; protect lane
  replace(client_order_id: string, lane: Lane, change: { quantity?: Dec; limit_price?: Dec;
      stop_price?: Dec }): Promise<Ack>
  getOrder(client_order_id: string): Promise<BrokerOrderView | 'not_found'>
  listOpenOrders(): Promise<BrokerOrderView[]>
  listFills(since: Ts, cursor?: string): Promise<{ fills: BrokerFillView[]; next_cursor?: string }>
  listPositions(): Promise<{ instrument_id: string; quantity: Dec; avg_price: Dec; broker_ts: Ts }[]>
  getBalances(): Promise<{ currency: string; equity: Dec; cash: Dec; settled_cash?: Dec;
    buying_power: Dec; margin_used?: Dec; broker_ts: Ts }>
  getQuote(instrument_id: string): Promise<{ bid?: Dec; ask?: Dec; last?: Dec; broker_ts: Ts }>
    // flatten reference only, when PriceCheck is stale; journaled with the flatten
  getCalendar(venue: string, from: Ts, to: Ts): Promise<{ open: Ts; close: Ts;
      session: 'pre'|'open'|'post' }[]>
  getTradability(instrument_id: string): Promise<{ tradable: boolean; halted?: boolean;
    shortable?: boolean; borrow_available?: boolean; fractionable?: boolean }>
  readAccountSettings(): Promise<Partial<BrokerAccountPolicy['expected']>>
  onEvent(handler: (e: BrokerEvent) => void): void
}
type Lane = 'protect' | 'normal'  // per the lane table decision; protect is never queued behind normal
type Ack = { client_order_id: string; broker_order_id?: string; outcome: 'accepted'|'rejected'|'unknown';
  reason_code?: BrokerRejectCode; raw_reason?: string; at: Ts }
// The adapter maps instrument_id <-> vendor symbol. Broker ids never reach agents or account Observations.
```

### BrokerCapabilities

*config*

```yaml
type AssetClass = 'equity'|'etf'|'crypto'|'fx'|'future'|'option'
type BrokerCapabilities = {               // probed at connect, checked against config
  vendor: string; adapter: 'sim'|'paper'|'live'; account_ref: string
  client_order_id: { supported: boolean; max_len: number; dedupe_window_h?: number }
    // live requires supported
  replace_supported: boolean; replace_atomic: boolean    // false: cancel, confirm, re-place
  streams: { orders: boolean; fills: boolean; positions: boolean; seq_numbers: boolean; fill_ids: boolean }
  rate_limits: { requests_per_min?: number; orders_per_sec?: number }  // from vendor docs, verified at setup
  per_asset_class: Partial<Record<AssetClass, {
    session_model: 'exchange_calendar'|'24x5'|'24x7'
    native_bracket: boolean; native_oco: boolean; exits_track_partial_fills: boolean
    exit_tif_follows_parent: boolean        // true: a day entry gives day exits
    exit_order_types: ('stop'|'stop_limit'|'trailing_stop')[]
    stops_trigger_outside_regular: boolean
    outside_regular_order_types: ('market'|'limit')[]   // the flatten must fit these
    open_orders_on_corporate_action: 'kept'|'adjusted'|'cancelled'|'unknown'
    short: 'none'|'locate_required'|'native'            // spot crypto: none
    margin_model: 'cash'|'reg_t'|'portfolio'|'leveraged'|'exchange_margin'
    settlement_lag_d: number                // US equities 1, spot crypto 0
    fractional: boolean; tif: ('day'|'gtc'|'gtd'|'ioc'|'fok')[]  // 'gtd': entry expires at expires_at
    gtc_expiry_days?: number                // risk re-places exits before this
    fees_on_fill_event: boolean             // false: fees post later as cash activity
  }>>
  paper_parity_gaps: string[]               // known paper-vs-live differences
}
```

### BrokerEvent

*event*

```ts
// Normalized by the adapter. Risk turns these into Order, Fill, Position and
// RiskState records and into account Observations on risk-store (broker ids removed).
type BrokerEvent =
  | { type: 'order_update'; client_order_id: string; broker_order_id: string
      status: Order['status']; filled_quantity: Dec; avg_fill_price?: Dec
      reason_code?: BrokerRejectCode; raw_reason?: string  // raw vendor text: journal only
      vendor_seq?: string; broker_ts: Ts; received_at: Ts }
  | { type: 'fill'; broker_fill_id: string                 // derived if the vendor has none
      broker_order_id: string; client_order_id?: string    // absent: a fill we did not place
      instrument_id: string; side: 'buy'|'sell'; quantity: Dec; price: Dec
      fee?: Dec; fee_currency?: string                     // absent: fee posts later
      executed_at: Ts; received_at: Ts }
  | { type: 'position'; instrument_id: string; quantity: Dec; avg_price: Dec; broker_ts: Ts }
  | { type: 'balance'; currency: string; equity: Dec; cash: Dec; buying_power: Dec
      margin_used?: Dec; broker_ts: Ts }
  | { type: 'connection'; state: 'up'|'down'|'degraded'; at: Ts }
  | { type: 'notice'; kind: 'maintenance'|'halt'|'resume'|'margin_call'|'liquidation'
      | 'corporate_action'; instrument_id?: string; starts_at?: Ts; ends_at?: Ts; at: Ts }
// received_at is the session clock; broker_ts and executed_at are the broker's clock.
```

### BrokerRejectCode

*config*

```yaml
// Fixed codes. The adapter maps vendor reasons to these; unmapped reasons -> BROKER_OTHER.
// Risk branches only on codes, never on raw_reason text.
type BrokerRejectCode =
  | 'BROKER_BUYING_POWER' | 'BROKER_NO_BORROW' | 'BROKER_NOT_SHORTABLE'
  | 'BROKER_HALTED' | 'BROKER_PRICE_BAND' | 'BROKER_DAY_TRADE'
  | 'BROKER_SESSION_CLOSED' | 'BROKER_ORDER_TYPE_UNSUPPORTED'
  | 'BROKER_QTY_HELD'          // shares already held by resting exits
  | 'BROKER_DUPLICATE_ID'      // dedupe hit: look up the original, do not resubmit
  | 'BROKER_RATE_LIMITED' | 'BROKER_AUTH' | 'BROKER_OTHER'
```

### BrokerAdapterConfig

*config*

```yaml
// Defined here. Their values live in risk's risk-limits.yaml under broker:, so
// limits_version and risk's loader cover them. Example defaults:
// Execution parameters are defined only in risk's RiskLimits: flatten_limit_offset_pct (1),
// flatten_reprice_s, order_ack_timeout_s (10), gap_slippage_alert_pct (1, alert only),
// recon_cash_tolerance_pct (0.05 = 0.05% of equity), stop_limit_offset_pct (2) and the
// unknown-order lookup rule. max_clock_skew_ms (1000) is the contract's shared parameter.
{
  "broker_rate_budget_pct": 50,        // share of the vendor's documented limit
  "fills_lookback_s": 3600,            // overlap when catching up fills from the cursor
  "maintenance_entry_block_min": 15,
  "exit_refresh_before_gtc_expiry_d": 5
}
```

### BrokerAccountPolicy

*config*

```yaml
type BrokerAccountPolicy = {
  // lives in risk's risk-limits.yaml under broker_account_policy (paper and live files only),
  // covered by limits_version
  account_ref: string                     // no mode field: mode comes from RiskLimits.mode
  expected: {
    dedicated_to_harness: true            // no manual trading in this account
    options_enabled: boolean              // false unless 'option' is allowed
    margin_enabled: boolean               // true only if allow_short or max_gross_exposure_pct > 100
    short_selling_enabled: boolean        // must equal allow_short
    futures_enabled: boolean; fx_enabled: boolean; crypto_enabled: boolean
    api_key_scopes: ('read' | 'trade')[]  // never transfer or withdraw
    withdrawals: 'disabled' | 'allowlisted_with_lock'
    ip_allowlist: string[]                // the risk host only
    console_2fa: true
    broker_side_caps?: { max_order_notional?: Dec; max_position_qty?: Dec;
      max_daily_orders?: number }         // looser than harness limits
    // While risk is down, broker_side_caps are the only account-level bound;
    // broker-held stops protect each position.
    operator_alerts: ('fill' | 'margin_call' | 'login' | 'key_created' | 'withdrawal_attempt')[]
  }
  verified_by: Record<string, 'api' | 'operator_attested'>  // attestations journaled with a date
  check_at: ('startup' | 'daily')[]
  on_mismatch: 'halt'
}
```

## Failure modes

| What breaks | How we notice | What happens |
|---|---|---|
| A submit, cancel or replace times out, or the connection drops mid-request, so the outcome is unknown. | No ack within `order_ack_timeout_s` (10), or a transport error after the request was sent. | Set the Order to `unknown` and its Bracket to `reconciling`, then look it up by `client_order_id` under risk's lookup rule: resend, with the same id, only if the broker dedupes on it, or after two `not_found` reads `order_ack_timeout_s` apart. Use a new attempt number only after the broker confirms a rejection. If it is still unknown, raise `recon_mismatch`. |
| The order and fill stream disconnects or silently drops messages. | A heartbeat gap, a sequence gap where the vendor provides sequence numbers, or a fill found by the periodic query that the stream never delivered. | Reject new intents while disconnected. On reconnect, pull fills from `cursor - fills_lookback_s` and open orders, dedupe, run the protection check, and reconcile before accepting intents. Past `broker_disconnect_halt_s` (60), raise a `broker_disconnect` kill switch (halt) and leave resting exits in place. |
| An exit leg disappears without a request from risk: the broker cancels or adjusts it for a split or other corporate action, a GTC order reaches its broker expiry, a day-TIF leg expires, or a child leg is rejected. | An `order_update` to cancelled, expired or rejected on a stop or target leg with no pending cancel from risk, or a protection check finding live stop quantity different from position quantity. | On the protect lane, re-place the stop at the Bracket's recorded `stop_price` and quantity (for a split, only after the store has a structured corporate-action observation to re-derive it from). If no stop is live within `exit_placement_timeout_s`, flatten with `close_reason` `protection_failure`; the resulting `account.bracket` row (event closed) wakes the agent through ushko's `order_events` system subscription. A successful re-place writes an `account.bracket` row with no event and alerts the operator. |
| After an entry fill, exit legs are not live or are sized for the wrong quantity (a partial fill, a rejected child leg, or a failed separate-order placement). | No accepted stop leg within `exit_placement_timeout_s` (5) of a fill, or open exit quantity that differs from the filled position quantity. | Replace the exit legs to match the filled quantity. Where replace is not atomic, cancel, confirm, then re-place. If a stop is still not live at the timeout, send a flatten order for the filled quantity with `close_reason` `protection_failure`; its `account.bracket` row (event closed) wakes the agent. |
| A stop fills far beyond its stop price, because of an overnight or weekend gap, a halt, or a stop that does not trigger outside regular hours. | A stop-leg fill whose price is beyond `stop_price` by more than risk's `gap_slippage_alert_pct` (1, alert only). | Journal the slippage against the Bracket and alert the operator. The realized loss counts toward `max_daily_loss_pct` and `max_drawdown_pct` as normal. The replay simulator models the same gap fills, so measured results include this risk. |
| A kill-switch flatten cannot complete: the broker rejects market orders outside the session, the shares are held by resting exits, or the venue is closed. | A flatten order rejected with `BROKER_SESSION_CLOSED`, `BROKER_ORDER_TYPE_UNSUPPORTED` or `BROKER_QTY_HELD`, or not filled within `flatten_reprice_s`. | For held shares, cancel the exit legs, confirm, and resize the flatten to the broker-confirmed remaining quantity. Where the venue does not accept a market order in the current session, use a marketable limit at the reference ± `flatten_limit_offset_pct` (`PriceCheck.ref` if not stale, else `getQuote`) and reprice it; if neither reference exists, keep the stop resting, send no limit, and alert the operator. If the venue is closed, re-place the stop if it was cancelled, queue the flatten for the open, and alert the operator. |
| The broker is down or in a maintenance window (planned windows are common at crypto venues and some brokers). | Planned windows come from the calendar and venue notices. Unplanned ones show up as 5xx errors and failed health checks. | Report a maintenance entry block from `maintenance_entry_block_min` (15) before a planned window until the window ends. Risk rejects open and add with `BROKER_UNAVAILABLE` until its first clean reconciliation after the window. Alert the operator at once about any open position whose exits are separate orders placed by risk, since those may be unmanaged while the venue or harness is down. |
| The broker rejects an order that risk accepted (buying power, no borrow, halted, price band, day-trade restriction, session closed). | An ack or status update with outcome rejected and a vendor reason. | Map the reason to a `BrokerRejectCode`, set the Bracket to rejected, and write an `account.order` event so ushko sends an `order_event` wake. Raw vendor text goes only to the journal. `max_consecutive_broker_rejects` (3) raises a `broker_rejects` kill switch. |
| Rate limiting from the broker (HTTP 429 or an equivalent vendor error). | A `BROKER_RATE_LIMITED` reject, or the adapter's own budget reaching `broker_rate_budget_pct`. | Back off normal-lane traffic first. Protect-lane requests keep their reserved share. If a protect-lane request is itself throttled (`BROKER_RATE_LIMITED` on lane protect, or not sent within `exit_placement_timeout_s`), risk halts at once with trigger `broker_rejects` and `details.kind` `protect_lane_throttled`, and alerts. |
| Broker position or cash differs from internal state because of a missed fill, a corporate action, a broker-side liquidation or margin close-out, a short buy-in, or a manual trade. | A Reconciliation qty diff above `recon_qty_tolerance` (0), a cash diff above `recon_cash_tolerance_pct` (0.05 = 0.05% of equity), a fill with no matching `client_order_id`, or a margin-call or liquidation notice. | Missed fills recovered from listFills are applied automatically, since the broker is the source of truth. A quantity diff that a structured corporate-action observation explains exactly is adopted automatically (`adopt_broker`, journaled, exits rescaled). Any other qty diff above `recon_qty_tolerance`, a fill with no matching `client_order_id`, an unexplained cash diff above `recon_cash_tolerance_pct`, or a margin-call or liquidation notice raises `recon_mismatch` (halt). Only a journaled operator action adopts those. |
| The broker clock and the session clock disagree. | `health().clock_skew_ms` above the shared `max_clock_skew_ms` (1000), measured from `broker_ts` on heartbeats and acks. | Block entries, because intent-age, freshness and expiry checks depend on the clock, and alert the operator. Exits and flattens continue. |
| API credentials are rejected, expire, or are suspected to have leaked. | `BROKER_AUTH` errors, a broker alert for a login or a new key, or account activity with no matching journal entry. | Stop sending orders and halt with a `KillSwitchEvent` with trigger `broker_auth`, and alert the operator. Resting exits stay at the broker. The operator rotates the key at the broker console. Keys are trade-only, so a leaked key cannot withdraw funds. |

## Build order

1. Define `BrokerAdapter`, `BrokerEvent`, `BrokerCapabilities` and `BrokerRejectCode`.
2. Build the replay simulator inside risk as its `SimBroker` adapter, following the FILL RULE: agent-intent orders fill only on intervals starting at or after `intent.created_at + replay_run_latency_s` (replay only; in paper and the shadow, from submit time), risk-originated orders only on intervals starting at or after submit, limits on trade-through, gapped stops at the first price beyond the stop, the stop first when a bar spans stop and target, fill qty capped at bar volume x `sim_max_bar_participation_pct` / 100, adverse `sim_slippage_bps`, and no fills while halted or closed. Add OCO exits and injectable rejects, timeouts, dropped messages and broker-initiated cancels.
3. Write a conformance suite against the interface and pass it on the simulator. It covers idempotent resubmit, lookup after an unknown outcome, bracket OCO, GTD or day entry expiry, GTC exits surviving the session close, exit resize after a partial fill, leg-aware cancels, flatten with held shares, the fills cursor with overlap, and the protection check. It also includes a table-driven boundary test of `broker_rate_budget_pct`: the adapter admits a request while requests in the vendor's window &lt; vendor limit x `broker_rate_budget_pct` / 100, tested at, below and above the boundary.
4. Build the paper adapter for the first candidate and pass the same suite against its paper account. Record each gap in `paper_parity_gaps` and in the capability flags.
5. Add reconciliation, stream gap recovery, the rate budget with its protect lane, and the clock-skew check. Then run fault drills: kill the stream, drop acks, restart risk mid-order, cancel a stop from the broker console, and flatten outside regular hours.
6. Lock down the live account at the broker, add the `BrokerAccountPolicy` check at startup and daily, and run only the read-only part of the suite against live.
7. Switch a strategy to the live adapter only after promotion. The only change is credentials and base URL, loaded into risk's secret store.

## Candidates to evaluate

- **Alpaca**: US equities, ETFs and crypto through one API with a paper account. Its docs list only simple orders for crypto (no bracket or OCO), and only limit orders for extended hours. Users report that bracket child legs inherit the parent's time-in-force. Verify paper-vs-live semantics, exit resizing on partial fills, `client_order_id` dedupe, how fees are reported, and GTC expiry.
- **Interactive Brokers**: Multi-asset (equities, futures, FX, options) with a paper account. Verify which API (TWS/Gateway or web API) suits headless Windows hosts, session and re-authentication requirements, daily maintenance windows, parent/child brackets and OCA groups, how orders are handled on corporate actions, paper fill realism, pacing limits, and market data subscriptions.
- **Tradier**: US equities and options over REST plus streaming, with a sandbox. Verify sandbox parity with live (data delay, fill simulation), OCO and OTOCO support with GTC legs, order and account event streaming, and client order id support.
- **OANDA**: FX through practice and live accounts on one API. Verify practice-account parity, stop-loss and take-profit attached on fill, how its position and trade model maps to `thesis_id`, weekend gap and financing behavior, and leverage settings by region.
- **Coinbase Advanced Trade**: Spot crypto, 24/7. Its docs describe attached take-profit/stop-loss orders (`trigger_bracket_gtc`) sized from the originating order. Its sandbox returns static, predefined responses, so it tests API shape but not fills; paper would use our simulator on live data. Verify bracket availability per product and region, trade-only key scopes, withdrawal allow lists, and fee reporting on fills.
- **Kraken**: Crypto spot and derivatives. No public spot sandbox was found. Its derivatives test environment has changed: a support page says the old public demo was decommissioned and testing is offered to qualified clients. Verify conditional close and stop orders, key permissions that allow trading without withdrawals, the maintenance schedule, and margin products by region.

## Open questions

- Which asset class comes first decides the shortlist. Equities-first can rely on native brackets and a paper account. Crypto-first must plan for separate exit orders and sandboxes that do not simulate fills.
- Cash or margin account for US equities? Margin is needed for shorting but brings day-trade rules, and a stop hit on the entry day counts as a day trade. Does risk need a day-trade counter? Check the current rules, which have been under revision.
- If `one_thesis_per_instrument` is turned off, the broker nets positions per instrument. Should each agent get its own sub-account, or should risk reconcile per-instrument sums and attribute fills by `client_order_id`?
- For corporate actions (splits, symbol changes, delistings), should risk re-derive and re-place stops automatically from a structured store observation, or halt the instrument until an operator acts?
- Should paper run against the broker's sandbox (a realistic API, possibly unrealistic fills), our simulator on live data (controlled fills, less API realism), or both in parallel with the differences journaled?
- Is risk's `recon_cash_tolerance_pct` (0.05 = 0.05% of equity) safe, given that some venues post fees and regulatory charges after the fill?
