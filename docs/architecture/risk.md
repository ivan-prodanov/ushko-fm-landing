# Risk and execution engine

**Deterministic code** · The only holder of broker keys; hard limits replace human approval.

The risk engine is the only component that can move money: it holds the broker credentials, checks every `OrderIntent` against hard limits in versioned config that agents cannot change, and turns accepted intents into bracket orders whose exits rest at the broker from the first fill. It is plain deterministic code with no LLM, never reads rationale, and accepts intents only from a live agent run that ushko started. It is the last defence: a compromised agent host can still submit any intent that is within limits on its granted thesis until `RunGrant.not_after`, and nothing more. It is asset-agnostic: exposure is quantity x price x multiplier, venue sessions come from the instrument's calendar (crypto is `continuous`), and margin and buying power come from broker balances.

[← System design overview](../architecture.md)

## Responsibilities

- Authenticate every `submit_intent` call: the identity fields must match the `RunGrant` that ushko minted at `start_run` for this run, and its `agent_version` must be cleared for the mode in the agent registry (a `wind_down` version may only reduce, close, cancel entries and tighten stops), so only a run that ushko started can trade, only with a cleared agent version, and only on its own thesis and that thesis's instrument.
- Run every `OrderIntent` through the pre-trade checks in contract order. Reply on `risk-agents` with one `RiskDecision` (accepted, resized or rejected), fsynced to the local outbox before the reply.
- Turn each accepted `open` or `add` into a Bracket (entry, stop and target) so exits rest at the broker from the first fill. Submit the entry good-till-date at `expires_at` where `BrokerCapabilities.per_asset_class.<asset_class>.tif` includes `gtd`; otherwise cap `expires_at` at the current session close and submit the entry as day TIF, using on-fill GTC exits when the native bracket would inherit a day TIF. Exit legs are always GTC. Carry out `reduce`, `close`, `cancel_entry` and `modify_exits` against existing brackets.
- close: cancel the bracket's exit legs, wait for confirmation, re-read the broker quantity, close exactly that quantity; if not filled within `flatten_reprice_s`, re-place the stop at its previous price. reduce: first resize the exit legs to (position - reduce quantity) by atomic replace where `BrokerCapabilities.replace_atomic` is true, else cancel, confirm and re-place; only then send the reduce order. `modify_exits`: an omitted stop or target means unchanged; a stop can never be removed or set null while the position is open (`STOP_REQUIRED`); every stop change passes step 10 against the current position and ref price.
- Own the Order and Bracket state machines, fills and positions. Publish each change as an `AccountEvent` Observation (source `account`) on `risk-store` so ushko can fire `order_event`, `position_pnl` and `risk_notice` wakes and agents can query them. Set `AccountEvent.event` on `account.order` and `account.bracket` rows per the mapping in the `AccountEvent` interface and leave it empty on other rows. `AccountEvent` snapshots omit `broker_order_id`, `broker_fill_id` and `account_ref`; those stay in risk and the journal.
- Reconcile orders, positions, executions and cash with the broker every `recon_interval_s`, at startup and on reconnect, and record a Reconciliation; the broker wins. Missed fills recovered from `listFills(since, cursor)` (read from the stored fills cursor minus `fills_lookback_s`) are applied and adopted. A qty diff that a structured corporate-action observation explains exactly is adopted automatically (`adopt_broker`, journaled, stop and target rescaled by the same ratio). A missing exit leg is re-placed at once. Any other qty diff above `recon_qty_tolerance`, an unknown order, a fill with no matching `client_order_id`, an unexplained cash diff above `recon_cash_tolerance_pct` (0.05 = 0.05%) of equity, or a margin-call or liquidation notice raises `recon_mismatch` (halt), and only a journaled operator action adopts it. After every reconciliation, write an `account.risk_state` Observation even if nothing changed.
- Keep `RiskState` current in `base_currency`: equity from broker balances at each reconciliation, marked forward between reconciliations with clean `PriceCheck` marks, `daily_pnl` against `start_of_day_equity` (reset at `daily_reset_at`) and `drawdown_pct` against `high_water_mark`, both adjusted for operator-journaled deposits and withdrawals. `mark_price` = `PriceCheck.ref` of a quality ok, non-stale `PriceCheck`, and sizing and exposure notionals use `PriceCheck.ref` (working entry orders count at their limit price, step 12). Compute `remaining_daily_loss` and `remaining_gross_exposure` for every `account.risk_state` snapshot. Risk writes an `account.position` row on every fill, on every clean mark that changes `mark_price` (at most once per `mark_interval_s` per position) and at every split adoption. `unrealized_pnl` is in `base_currency` and `unrealized_pct` = `unrealized_pnl` x 100 / (|quantity| x `avg_entry_price` x multiplier). ushko's `position_pnl` reads these two fields and computes nothing. Fire KillSwitchEvents on the triggers in the kill trigger table.
- Positions are marked only with `PriceCheck` prices whose quality is ok; only a clean mark may update `high_water_mark`. Marks run every `mark_interval_s` (10). Before acting on a `daily_loss` or drawdown trigger, confirm it: act if broker `getBalances()` equity also breaches, or after two consecutive clean marks `mark_interval_s` apart breach.
- Measure `stale_feed_halt_s` and `stale_feed_flatten_s` at source level from `SourceHealth(market).last_known_at`. While the store is unreachable, equity for `daily_loss` and drawdown comes from broker `getBalances()` on each `recon_interval_s`. A held instrument whose `PriceCheck` stays stale &gt; `stale_feed_halt_s` while its venue is open or continuous and the source is ok raises an operator alert and blocks entries on that instrument; it does not halt.
- On entering `reduce_only`, halted or flattening, cancel every working entry order at once (a partly filled entry keeps its filled quantity and its exits), so no resting entry can add risk after a limit trips.
- Flatten on kill switch or operator command: cancel working entries; per position, when the venue is open, cancel its exit legs and wait for confirmation, re-read the broker quantity, then close exactly that quantity. Use a market order when the venue accepts one in the current session; otherwise a marketable limit `flatten_limit_offset_pct` through a reference = `PriceCheck.ref` if not stale, else `BrokerAdapter.getQuote(instrument_id)`, repriced every `flatten_reprice_s` up to `flatten_max_attempts`. If neither reference is available, keep the stop resting, send no limit and alert the operator. If still not flat, re-place the stop at its previous price and alert. Venue closed: queue the flatten for the next open, with the stop resting.
- Close each bracket at `holding_deadline` = the bracket's first fill + `max_holding_period_d` (`close_reason` `max_holding`), close any bracket at Instrument.expiry - `force_close_before_expiry_d` (`close_reason` `max_holding`), and cancel entries still unfilled at `expires_at` (bracket `cancelled`), so no position or order outlives its stated horizon.
- Hold the only broker credentials and the `BrokerAdapter` for the current mode: `SimBroker` in replay, a broker sandbox or `SimBroker` in paper, the live API in live. In replay, risk registers its timers (`expires_at`, max-holding deadlines, split `ex_date` timers, mark and reconciliation timers) with the store's replay feeder.
- Send heartbeat(`producer_id`, `clock_at`) to the journal every `journal_heartbeat_s` (5).
- Every `mark_interval_s`, look up the events of each thesis that has a working entry and an event set, and cancel on the protect lane, journaled, any entry whose events are no longer `confirmed`. Positions are never closed for this; the agent decides.

## Inputs

| From | What |
|---|---|
| [LLM agents](agents.md) | `OrderIntent` plus the run's `RunGrant` through the `submit_intent` tool (`agents-risk`). The agent runtime fills identity fields; the call blocks until the `RiskDecision` is ready. The `RunGrant` is minted by ushko at `start_run` and presented by the runner with each `submit_intent`. |
| [Point-in-time data store](store.md) | `PriceCheck` for the intent's instrument and, on a mark timer, for every held instrument, plus `SourceHealth` per source (`store-risk`). `PriceCheck` carries `adv_quantity` over `PriceCheck.adv_lookback_d` (owned by the market adapter config) when `volume_source` is consolidated or `single_venue`; the store's `EvidenceLookup` (contract shape) returns found, missing and lookahead for the intent's evidence ids as of min(`created_at`, `received_at`), and the latest status of each event in the intent's event set (`RunGrant.event_refs` and the events of cited `event.state` rows) as of `received_at`. In replay, the store's as-of universe for `ReplaySessionConfig.universe_rule` at the session clock. |
| [Broker](broker.md) | Order acks and status updates, fills, positions, balances from getBalances(), quotes from getQuote, and BrokerEvents through onEvent carrying `broker_ts` (`broker-risk`), plus answers to reconciliation and fill-history (listFills) queries. |
| operator (control plane, not a graph node) | Versioned limits config (including the agent registry), the ushko `RunGrant` public key, journaled cash flows (deposits and withdrawals), and manual kill switch, clear-to-normal and flatten commands. Each one is journaled. |
| session clock | The only time source: simulated in replay and owned by the store's replay feeder, wall clock in paper and live. Every timer (reconciliation, marks, expiry, max holding, split `ex_date`) runs off it, and in replay risk registers these timers with the replay feeder, so replay is deterministic. |

## Outputs

| To | What |
|---|---|
| [LLM agents](agents.md) | `RiskDecision` (`risk-agents`) with outcome, `reject_codes`, per-limit checks, approved quantity and prices, `bracket_id`, `price_observation_id` and `limits_version`, and, for open and add, `approved.expires_at` and `approved.entry_tif`. Accepted means queued for the broker, not filled. |
| [Broker](broker.md) | Order submit, cancel and replace for entry, stop, target, close and flatten legs, native bracket or OCO submissions, quote lookups for flatten pricing, and reconciliation queries (`risk-broker`). |
| [Point-in-time data store](store.md) | `AccountEvent` payloads as Observations with source `account` (`account.order`, `account.fill`, `account.bracket`, `account.position`, `account.risk_state`) over the contract-added `risk-store` edge, with `event` set on order and bracket rows. Risk sets `AccountEvent.agent_id` on `account.order`, `account.fill`, `account.bracket` and `account.position` rows from the originating intent's `agent_id`, and omits it on `account.risk_state` rows. `AccountEvent` snapshots omit `broker_order_id`, `broker_fill_id` and `account_ref`; those stay in risk and the journal. Every `account.risk_state` snapshot includes `remaining_daily_loss`, `remaining_gross_exposure` and `limits_version`. The `account.risk_state` row written when `RiskState.state` changes (automatic moves, operator clears, the `daily_reset_at` auto-clear) carries `state_change?: { from, to }` (`RiskState`['state'] values); heartbeat rows with no state change omit it. Ushko's `risk_notice` system subscriptions match on `state_change.to`. |
| [Point-in-time data store](store.md) | After every reconciliation (every `recon_interval_s`), write an `account.risk_state` Observation even if nothing changed. It serves as the account heartbeat behind the store's account `SourceHealth`; these heartbeat rows carry no `state_change`. |
| [Journal and replay](journal.md) | A `JournalEntry` for every `RiskDecision`, Bracket, Order (including `order.pending_send` and `order.not_sent`), Fill, Position, `RiskState` change, `KillSwitchEvent`, Reconciliation, `intent.retired`, cash flow and limits change (`risk-journal`), shipped in order from risk's local write-ahead outbox. |
| [Journal and replay](journal.md) | heartbeat(`producer_id`, `clock_at`) every `journal_heartbeat_s` (5, a journal parameter) on `risk-journal`. The reply { `journal_clock_at`, healthy } is an early signal: while the last reply had healthy false, new intents are rejected with `JOURNAL_UNAVAILABLE`. The journal alerts the operator when risk has sent no heartbeat for `producer_heartbeat_alert_s` (60). |
| operator (alert channel, not a graph node) | Alerts on every `KillSwitchEvent`, reconciliation mismatch, failed flatten, flatten with no reference price, invalid `RunGrant`, broker-initiated cancel of an exit leg, stop-limit leg triggered but unfilled, held instrument stale while its source is ok, and clock skew. |

## Carried over from Ushko

- Ushko's stored-key dedupe of wakes becomes the intent `idempotency_key` and the deterministic `client_order_id`.
- Ushko's pre-armed safety-net deadline wakeup becomes broker-held GTC exits: protection is armed at entry and does not depend on the engine staying up.
- Ushko waking the right agent on the right ticket becomes the `RunGrant`: a wake on a thesis is the only thing that lets an agent trade that thesis.
- Catch-up from stored baselines after downtime becomes startup reconciliation: rebuild from the outbox and journal, then compare with broker state and executions before acting.
- Ushko's polling loop lives on as the reconciliation timer. The broker stream is primary and the poll is the safety net.
- The activity log and dashboard become the journal-backed risk view: `RiskState`, open brackets, kill switch history and recent decisions.

## Design decisions

1. The decision is a pure function of (intent, `received_at`, `RiskState`, `PriceCheck`, evidence and event-status lookups, `RunGrant.event_refs`, the recorded thesis event sets, `SourceHealth(events)`, positions, balances, limits). The `RiskDecision` journals the event statuses and health it used and the resulting thesis event set, so a decision can be re-derived and the sets rebuilt after a restart. It makes no LLM call and never reads rationale.

   *Why:* The same code gives the same answer in replay, paper and live, a journaled decision can be re-derived exactly, and injected text has nothing to talk to.

2. Identity fields (`agent_id`, `agent_version`, `agent_run_id`, `wake_id`, `thesis_id`, Scoped, `created_at`) are set by the agent runtime, not the model, and must match the `RunGrant` ushko minted at `start_run`, which must not be past `not_after`. Risk recomputes `idempotency_key` from its inputs, including `OrderIntent.intent_seq`.

   *Why:* Without this, any process on a farm PC, or a model that writes another agent's id, could submit intents outside a wake. The grant also enforces the brief's rule that only ushko starts runs.

3. Risk enforces promotion: `RunGrant.agent_version` must be listed in the agent registry in risk-limits as cleared for Scoped.mode, or step 1 rejects with `AGENT_NOT_CLEARED`. The registry is operator-only and versioned in `limits_version`. Demotion moves a version to `wind_down`, so a demoted version can still reduce, close and tighten its open positions but cannot add risk.

   *Why:* Promotion stays an operator config change that agents cannot make, and a version cleared only for replay cannot trade in paper or live even with a valid grant.

4. Each thesis is bound to one instrument: open and add require `RunGrant.thesis_instrument_id` equal to `intent.instrument_id`, and risk records `thesis_id` -&gt; `instrument_id` on the first accepted open and rejects any later mismatch (`THESIS_INSTRUMENT_MISMATCH`). Harness checks are advisory.

   *Why:* An injected or compromised run can then trade only its granted thesis's instrument within hard limits; the only enforced bound is risk's own checks.

5. Evidence and intent-age checks use min(`intent.created_at`, `received_at`), and an intent dated more than `max_clock_skew_ms` (the contract's shared value) after `received_at` is rejected.

   *Why:* `created_at` is agent-supplied. A future-dated intent would otherwise pass the look-ahead check with evidence it could not have had.

6. Steps 1-3b (schema and grant, idempotency, risk state, broker connectivity) stop at the first failure. Steps 4-13 all run; a check whose inputs already failed is recorded as `fail` with observed null, and a check that does not apply to the action is recorded as `n/a`.

   *Why:* One reply tells the agent everything that is wrong, so it cannot map limits by trial and error. Rejected intents still count toward `max_intents_per_agent_per_hour`.

7. Freshness (`PRICE_STALE`, `CLOCK_SKEW`) applies only to open and add. reduce and close need the venue open or continuous but no fresh price; `cancel_entry` and `modify_exits` run at any time and skip steps 6 and 9.

   *Why:* A stale price must not block a position from being reduced or protected; only risk-increasing actions depend on a current price.

8. Until FX conversion exists, intents whose `Instrument.quote_currency` or `size.notional` currency differs from `base_currency` are rejected with `CURRENCY_NOT_SUPPORTED`. All exposure, risk-per-trade and P&L figures are in `base_currency`.

   *Why:* Summing amounts in different currencies without conversion would misstate exposure and loss limits.

9. Exits are placed in this order of preference: native bracket (where `BrokerCapabilities.per_asset_class.<asset_class>.native_bracket`); broker OCO placed on the entry fill (where `.native_oco`); separate broker stop and target placed on the fill. Engine-managed exits are used only if `allow_engine_managed_exits` is set (off by default). Exit legs are always GTC. Submission forms: a native bracket is `submit({ order: entry, exits: { stop, target } }, 'normal')`; an entry without native exits is `submit({ order: entry }, 'normal')`; an OCO exit pair placed on the entry fill is `submit({ oco: { stop, target } }, 'protect')`; every other request takes the lane given by the broker section's lane table (protect: exits, every cancel, every position-reducing order; normal: entries and queries).

   *Why:* Broker-held exits keep working when our host, network or engine is down. A day-TIF exit would silently expire overnight and leave the position bare.

10. The entry is submitted GTD at `expires_at` wherever `BrokerCapabilities.per_asset_class.<asset_class>.tif` includes `gtd`. Otherwise risk caps `expires_at` at the current session close and submits the entry as day TIF; if a native bracket would then give day exits, risk uses on-fill GTC exits instead. Risk reports the effective expiry and the chosen TIF in `RiskDecision.approved.expires_at` and `approved.entry_tif`, so the agent sees when its entry was capped at the session close.

   *Why:* The broker then expires the entry at the agent's stated horizon without depending on our timer, and exits never inherit a day TIF.

11. Protective stops are stop (market) orders, not stop-limit, unless the venue offers only stop-limit; then the stop-limit's limit price is set `stop_limit_offset_pct` beyond the trigger and the gap risk is flagged on the bracket. `gap_slippage_alert_pct` is used only for the slippage alert. Alert when a stop-limit leg stays triggered but unfilled longer than `exit_placement_timeout_s`.

   *Why:* A price gap can skip past a stop-limit and leave the position with no exit. Slippage is the smaller failure.

12. Prices are as-traded (unadjusted) everywhere in risk. Intent prices (`limit_price`, stop, target) must already be on the tick grid. Risk never rounds them and rejects an off-tick price at step 9 with `TICK_INVALID`; the agents harness normalises before sending. Derived-price rounding rule, used only for prices risk derives itself (flatten limits, stop-limit limit prices, split-rescaled stops and targets): stops round toward less loss (long stop up, short stop down), targets round toward the current price (long target down, short target up), and flatten and stop-limit limit prices round toward more marketable (sell down, buy up). Quantities risk derives (resizes, split rescales) floor to `lot_size`.

   *Why:* Mixing split-adjusted store prices with broker prices would mis-size orders by the split ratio, and rounding the wrong way can push risk per trade over the limit.

13. Positions are marked only with quality ok prices, and only a clean mark may update `high_water_mark`. A `daily_loss` or drawdown trigger acts only when broker `getBalances()` equity also breaches or two consecutive clean marks `mark_interval_s` apart breach.

   *Why:* A single suspect print must not flatten the book or inflate the high-water mark that later drawdowns are measured from.

14. Splits. When the store holds a structured `corp_action.split` observation (from, to, `ex_date`) for an instrument with an open Position, risk registers a timer at 00:00 on `ex_date` in the venue's time zone (from `Instrument.session_calendar`) and reconciles when it fires. From then until the split is applied, risk does not mark the instrument (the Position keeps its last clean `mark_price`), writes no `account.position` row for it from marks, and treats its `PriceCheck` as stale for open and add (`PRICE_STALE`). Risk applies the split at the first reconciliation in which the broker quantity equals internal quantity x (to / from) floored to `lot_size`. Any remainder is cash in lieu, and the same observation explains it. Applying the split is one transaction, journaled as Reconciliation.action `adopt_broker`: Position.quantity, Bracket.quantity and `Bracket.filled_quantity` are multiplied by to / from, and `avg_entry_price`, the last clean `mark_price`, `stop_price` and `target_price` are multiplied by from / to, then rounded by the derived-price rounding rule. Risk then writes `account.position` and `account.bracket` rows with no event and compares the broker exit legs with the rescaled values. It replaces or re-places any leg that differs, on the protect lane, and closes with `close_reason` `protection_failure` if no stop is live within `exit_placement_timeout_s`. Only then do marks resume. equity, `start_of_day_equity` and `high_water_mark` do not change. If the split is not applied by the first open session on `ex_date`, alert the operator; marks and entries on the instrument stay suppressed until it is applied. Separately, risk never marks an instrument while its latest reconciliation shows an unexplained qty diff, so an unannounced split halts with `recon_mismatch` instead of firing a false `daily_loss` or drawdown.

   *Why:* A post-split price marked against the pre-split quantity looks like a loss of the split ratio, and two clean marks would confirm a false `daily_loss` or drawdown.

15. Stale-feed kill timers are measured at source level from `SourceHealth(market).last_known_at` while `expected_now`; per-instrument price age gates only entries through `PriceCheck`. A held instrument stale while its source is ok alerts and blocks entries on it but does not halt.

   *Why:* A dead feed should halt and then flatten, but one quiet or halted instrument should not stop the whole account.

16. `halted` and `flattening` reject every agent intent, closes included. `reduce_only` admits only `reduce`, `close`, `cancel_entry` and stop-tightening `modify_exits`. Entering any non-normal state cancels all working entries.

   *Why:* A halt usually means our view of positions is in doubt (mismatch, disconnect); a close computed from a wrong quantity can reverse the position, so only flatten, which re-reads broker quantity first, may close in halted.

17. Stop changes use the broker's atomic replace where `BrokerCapabilities.replace_atomic` is true. Otherwise cancel, wait for confirmation, then place the new stop; if it is not live within `exit_placement_timeout_s`, close the position with `close_reason` `protection_failure`.

   *Why:* Placing the new stop before cancelling the old risks both filling and reversing the position; cancelling first leaves a short unprotected window, which must be bounded.

18. RiskDecisions and every order are fsynced to the local outbox first. Risk-increasing orders (entry legs of open and add) are sent only after the journal acks their `order.pending_send`. With no ack within `journal_ack_timeout_ms` (500), the entry is not sent, `order.not_sent` is journaled later, and new intents are rejected with `JOURNAL_UNAVAILABLE`. Risk-reducing actions (exit placement, cancels, reduce, close, flatten) are sent straight after the local fsync and shipped in order. `journal_lag_reject_s` (5) is an additional early-reject signal. Exception: after an `outbox_failure`, every protect-lane action in the broker lane table (cancels of working entries, exit placement and resize, `protection_failure` closes, the overshoot close, `max_holding` and `force_close_before_expiry` closes, and flatten) is still sent without the local fsync, as set out in the kill trigger table; agent-initiated close and reduce are not sent, because all intents are rejected.

   *Why:* No risk can be added that the journal has not recorded, while a journal outage never blocks a protective stop, a close or a flatten.

19. `daily_reset_at` is one account-level time (example 17:00 America/New_York for equity and FX accounts, 00:00 UTC for crypto-only accounts). It resets `start_of_day_equity` and the `max_daily_loss_pct` budget and auto-clears daily-loss `reduce_only`, whatever the instrument mix.

   *Why:* A mixed account needs one unambiguous day boundary for its loss limit.

20. In replay, step 4 uses only the store's as-of universe for `ReplaySessionConfig.universe_rule`. A replay-mode limits file must have `allowed_instruments` [] and the loader refuses a non-empty list. A hand-picked list is expressed only as `universe_rule` kind `static_list`, which `session.started` flags as `static_universe` true.

   *Why:* A hand-picked list chosen with hindsight is survivorship bias; flagging it lets the journal refuse the replay gate for that session.

21. Each mode uses its own broker account or sub-account with no manual trading in it, and `one_thesis_per_instrument` stays true.

   *Why:* Brokers report one net position per instrument per account. With both rules every broker position maps to exactly one thesis and any foreign position is a real mismatch, not noise.

22. Broker keys live only in the risk process, loaded from an OS secret store. In paper (broker sandbox) and live, risk runs on a dedicated host with no coding agents and no farm-agent logins. The same-PC separate-OS-account option is allowed only in replay, where no real keys exist. Each mode has its own keys, scoped to trading, with withdrawals disabled and IP allowlisting where the broker offers them. Keys are never logged, journaled or put in environment variables.

   *Why:* Farm agents have shell access on their PCs, so keys there would make the LLM boundary meaningless.

23. Risk bounds the loss per world event, keyed on what ushko signs and what the agent cites (R5). An intent's event set is `RunGrant.event_refs` plus the `event_id` of every `event.state` row in its evidence; risk records it into the thesis's event set at the first accepted open and on each accepted add. Step 8 rejects an open or add when any event in the intent's set is not `confirmed` as of `received_at`, or `SourceHealth(events)` is not ok (`EVENT_UNCONFIRMED`). Step 12 caps each event's usage at `max_open_risk_per_event_pct` (`EVENT_EXPOSURE`), resized to fit: risk from entry to stop on filled quantity, working entries and realized net loss, over the theses whose event set contains it. reduce and close are never blocked, and both codes are terminal for the run. A thesis with no event set is bounded only by the general limits.

   *Why:* An agent can cite any evidence, but it cannot forge a signed grant, and citing an event only adds checks. Measuring from entry and keeping realized losses means stop-outs and adverse moves do not free the cap, so one fake event that gets through costs at most about 1.5% of equity if stops fill at their prices; gaps through stops, and a split that records the event under two `event_id`s, are the residual, and `max_total_open_risk_pct` and `max_daily_loss_pct` still apply. Reading event status at `received_at`, not at the evidence `as_of`, catches a dispute that lands while the intent is in flight. Recording the set per thesis catches an add on a later review wake, which a check on each grant alone would miss.

## Interfaces

### submit_intent and RunGrant

*tool*

```ts
// Tool the agent runtime exposes to the model. The runtime, not the model, fills identity fields.
submit_intent(intent: OrderIntent, grant: RunGrant) -> RiskDecision   // synchronous
RunGrant { agent_run_id, wake_id, agent_id, agent_version, thesis_id, thesis_instrument_id?, event_refs?, mode, session_id,
  started_at, not_after = started_at + max_run_s, key_id, sig }
  // minted by ushko at start_run and presented by the runner with each submit_intent
// Transport: authenticated channel (mTLS) from the registered runner host to the risk host;
// nothing else listens.
// Step 1 verifies: sig valid for key_id; session clock <= not_after;
//   grant fields equal the intent's                                       => RUN_NOT_ACTIVE
//   RunGrant.agent_version in agent_registry[agent_id][Scoped.mode].cleared => continue; in
//   .wind_down => continue
//     only for reduce, close, cancel_entry and stop-tightening modify_exits (the same set
//     reduce_only admits),
//     else AGENT_NOT_CLEARED; in neither list => AGENT_NOT_CLEARED
//   idempotency_key == hash(agent_id, thesis_id, wake_id, intent.intent_seq), with agent_id, thesis_id and
//     wake_id as checked against the RunGrant => else SCHEMA_INVALID
// thesis_instrument_id is absent for scan theses; open|add then fail step 4 (THESIS_INSTRUMENT_MISMATCH).
// received_at = session clock at receipt; not a field the agent can set.
// Repeated idempotency_key: same payload_hash => original RiskDecision, nothing placed;
//   different payload_hash => IDEMPOTENCY_CONFLICT, nothing changed.
// outcome accepted|resized = written ahead and queued for the broker, NOT filled. Broker results
//   arrive later as account.* Observations on risk-store; ushko turns them into order_event wakes.
// Reply deadline decision_timeout_ms; on timeout the runtime retries with the same idempotency_key.
```

### get_decision (harness only)

*api*

```text
get_decision(run_grant: RunGrant, intent_seq: number) -> { decision: RiskDecision } | { not_found: true }
// on agents-risk; called only by the agents harness, never by the model.
// Grant checks as in step 1: sig valid for key_id, session clock <= not_after, Scoped matches;
//   otherwise RUN_NOT_ACTIVE.
// key = hash(run_grant.agent_id, run_grant.thesis_id, run_grant.wake_id, intent_seq),
//   so a run sees only its own wake's intents.
// Serialized with submit_intent on the same key; an intent in processing is answered after its
//   RiskDecision is fsynced.
// not_found: risk retires the key, journals intent.retired { idempotency_key, retired_at } and keeps it
//   for idempotency_ttl_h (72).
// Places nothing and does not count toward max_intents_per_agent_per_hour.
```

### Pre-trade pipeline: steps 1-5

*api*

```ts
// step: rule => reject codes. Steps 1-3b stop at the first failure; steps 4-13 all run.
// Risk emits exactly the contract RejectCode values. A check that does not apply to the action
// is recorded 'n/a'.
1 schema and grant: JSON schema + schema_version; stop+target for open|add;
    bracket_id otherwise => SCHEMA_INVALID;
  RunGrant sig valid for key_id, session clock <= not_after,
      grant fields equal the intent's => RUN_NOT_ACTIVE;
  RunGrant.agent_version in agent_registry[agent_id][Scoped.mode].cleared => continue;
      in .wind_down => continue only for
  reduce, close,
      cancel_entry and stop-tightening modify_exits (the same set reduce_only admits),
      else AGENT_NOT_CLEARED;
  in neither list => AGENT_NOT_CLEARED; idempotency_key == hash(agent_id, thesis_id, wake_id,
      intent.intent_seq), with
  agent_id, thesis_id and wake_id as checked against the RunGrant => else SCHEMA_INVALID
2 idempotency: same key, same payload_hash => original decision;
    different payload_hash => IDEMPOTENCY_CONFLICT;
  a key retired by get_decision => RUN_NOT_ACTIVE, nothing placed
3 state: halted|flattening reject all => STATE_HALTED; reduce_only admits only reduce|close|cancel_entry|
  tightening modify_exits => STATE_REDUCE_ONLY; outbox unwritable, shipping lag > journal_lag_reject_s, an
  order.pending_send ack timed out (journal_ack_timeout_ms) with no journal ack since, or the last journal
  heartbeat reply had healthy false => JOURNAL_UNAVAILABLE
3b broker: open|add while BrokerAdapter.health().connected is false, any bracket is reconciling,
    or health().entry_blocks has a
  maintenance block covering now (risk keeps it until its first clean reconciliation after the
      window) => BROKER_UNAVAILABLE
4 instrument: paper and live: in allowed_instruments;
    replay: in the store's as-of universe for ReplaySessionConfig.universe_rule
  at the session clock (allowed_instruments is not read); and valid at now => INSTRUMENT_NOT_ALLOWED;
  asset class in allowed_asset_classes => ASSET_CLASS_NOT_ALLOWED;
  Instrument.quote_currency and size.notional.currency == base_currency => CURRENCY_NOT_SUPPORTED;
      short only if allow_short => SHORT_NOT_ALLOWED;
  open|add: RunGrant.thesis_instrument_id present (absent for scan theses) and == intent.instrument_id;
      risk records thesis_id ->
  instrument_id on the first accepted open and rejects any later intent on that thesis for
      another instrument => THESIS_INSTRUMENT_MISMATCH;
  open|add: Instrument.expiry (when set) - now < min_days_to_expiry_for_entry => EXPIRY_TOO_CLOSE;
  bracket belongs to agent_id+thesis_id => BRACKET_NOT_FOUND; side fits action and position => SIDE_MISMATCH
5 venue: open|add need venue_state in entry_sessions; reduce|close need venue_state open or continuous but no
  fresh price; cancel_entry|modify_exits run at any time and skip steps 6 and 9 => VENUE_CLOSED;
  open|add on a venue with a calendar_mismatch block in health().entry_blocks => VENUE_CLOSED
```

### Pre-trade pipeline: steps 6-13

*api*

```ts
// Continues steps 1-5. *_pct values are percentages (2 = 2%): formulas divide by 100 or
// multiply a ratio by 100.
6 freshness (open|add only): PriceCheck.stale false; age_ms <= max_price_age_s x 1000;
    instrument not between its split
  ex_date timer and split adoption (Splits decision) => PRICE_STALE;
  health().clock_skew_ms <= max_clock_skew_ms (contract), else CLOCK_SKEW
7 age: created_at <= received_at + max_clock_skew_ms => INTENT_FUTURE_DATED;
  received_at - created_at <= max_intent_age_s; received_at >= expires_at also => INTENT_TOO_OLD;
  open|add: expires_at > created_at + max_entry_lifetime_d => ENTRY_LIFETIME_TOO_LONG
8 evidence: 1..max_evidence_ids ids,
    sent to the store's EvidenceLookup with as_of = min(created_at, received_at);
  any id in missing => EVIDENCE_MISSING; any id in lookahead => EVIDENCE_LOOKAHEAD;
      a lookup error or timeout counts as every id missing;
  open|add: the same lookup sends event_ids = RunGrant.event_refs and events_as_of =
      received_at; the intent's event set = event_refs plus the event_id of every cited
      event.state row; any event in it whose latest revision is not confirmed (unknown
      counts as not confirmed), or SourceHealth(events) not ok => EVENT_UNCONFIRMED;
      reduce and close are never blocked by it
9 band: entry market only if allow_market_entry (reduce|close may be market) => MARKET_ENTRY_NOT_ALLOWED;
  |limit - ref| / ref x 100 <= max_entry_deviation_pct, ref = PriceCheck.ref => PRICE_BAND;
      prices on tick => TICK_INVALID
10 stops: stop present => STOP_REQUIRED; long stop < min(entry, ref),
    target > entry (short mirrored) => STOP_WRONG_SIDE;
  |entry - stop| / entry x 100 <= max_stop_distance_pct => STOP_TOO_WIDE;
      no widening unless allow_stop_widen => STOP_WIDEN;
  modify_exits: omitted stop|target = unchanged;
      stop never removed or null while the position is open (STOP_REQUIRED);
  every stop change is checked here against the current position and ref price
11 sizing: qty = floor_to_lot(min(requested, notional, risk-per-trade, liquidity,
    buying_power)), where liquidity =
  adv_quantity x max_adv_participation_pct / 100 only if PriceCheck.adv_quantity (over
      PriceCheck.adv_lookback_d) is present,
      else 'n/a';
  reduce|close quantities capped at the broker-confirmed position qty and exempt from min_resize_fraction;
  resize rule => resized | SIZE_BELOW_MIN, INSUFFICIENT_BUYING_POWER
12 exposure (base_currency, working entries at limit): gross => GROSS_EXPOSURE;
  net = |sum of signed position notionals + signed working entry notionals| x 100 / equity <=
      max_net_exposure_pct => NET_EXPOSURE;
  total open risk = (sum over open brackets of filled_qty x |mark - stop| x multiplier + working entries at
  qty x |entry - stop| x multiplier + est costs) x 100 / equity <= max_total_open_risk_pct => TOTAL_OPEN_RISK;
  per event: for each event in the thesis's event set after this intent (recorded set plus
      the intent's event set), usage = (sum over the theses whose event set contains it,
      this intent included, of filled_qty x loss from avg_entry_price to stop (0 once the
      stop is past entry) x multiplier + working entries at qty x |entry - stop| x
      multiplier + est costs + realized net loss since the thesis recorded the event)
      x 100 / equity <= max_open_risk_per_event_pct => EVENT_EXPOSURE; stop-outs and marks
      never free usage;
  max_open_positions => MAX_OPEN_POSITIONS; one_thesis_per_instrument => THESIS_CONFLICT;
      resized where it fits
13 rate: intents/agent/hour (rejections count) => INTENT_RATE;
  new risk-increasing entry orders/min > max_orders_per_minute => ORDER_RATE
```

### RiskLimits

*config*

```yaml
# The only full RiskLimits definition. The contract's HARD LIMITS list is its hard-limit subset;
# names and example values here must match it.
# risk-limits.yaml: versioned, operator-only, stored and edited off agent hosts; limits_version = content hash
# Every *_pct value is a percentage (2 = 2%). Formulas divide by 100.
# Example defaults, not recommendations. Percentages are of current equity unless stated; money
# is in base_currency.
# risk per trade = qty x |entry - stop| x multiplier + qty x entry x multiplier x est_cost_bps / 1e4
mode: replay
  # replay | paper | live; part of limits_version. One file per session: a replay session
  # chooses its file by ReplaySessionConfig.limits_version, so quotes and bar-only replay files
  # are separate files
pricing_profile: quotes
  # replay only: quotes | bar_only; must equal ReplaySessionConfig.pricing; part of
  # limits_version
universe:  { base_currency: "USD", allowed_instruments: [], allowed_asset_classes: [equity],
    allow_short: false }
agent_registry: { <agent_id>: { replay: { cleared: [versions], wind_down: [versions] },
    paper: { cleared: [...], wind_down: [...] }, live: { cleared: [...], wind_down: [...] } } }
  # operator-only; demotion moves a version from cleared to wind_down
sizing:    { max_position_notional_pct: 10, max_risk_per_trade_pct: 1, est_cost_bps: 10,
             max_adv_participation_pct: 1, min_resize_fraction: 0.25 }
exposure:  { max_gross_exposure_pct: 100, max_net_exposure_pct: 100, max_total_open_risk_pct: 5,
             max_open_risk_per_event_pct: 1.5,
             max_open_positions: 10, one_thesis_per_instrument: true }  # leverage only as gross above 100
stops:     { require_stop: true, max_stop_distance_pct: 15, allow_stop_widen: false }
entry:     { allow_market_entry: false, max_entry_deviation_pct: 2, entry_sessions: [open],
             max_entry_lifetime_d: 5, min_days_to_expiry_for_entry: 10 }
freshness: { max_price_age_s: 60, max_intent_age_s: 120, max_evidence_ids: 50 }
rate:      { max_orders_per_minute: 10, max_intents_per_agent_per_hour: 20, order_rate_kill_per_minute: 30 }
loss:      { daily_reset_at: "17:00 America/New_York", max_daily_loss_pct: 2, max_drawdown_pct: 10,
             max_holding_period_d: 30, force_close_before_expiry_d: 3 }  # crypto-only account: "00:00 UTC"
kill:      { stale_feed_halt_s: 120, stale_feed_flatten_s: 900, broker_disconnect_halt_s: 60,
             max_consecutive_broker_rejects: 3, recon_qty_tolerance: 0, recon_cash_tolerance_pct: 0.05 }
               # = 0.05% of equity; mismatch when |unexplained cash diff| x 100 / equity >
               # recon_cash_tolerance_pct
execution: { recon_interval_s: 60, mark_interval_s: 10, exit_placement_timeout_s: 5, order_ack_timeout_s: 10,
             decision_timeout_ms: 2000, journal_ack_timeout_ms: 500, journal_lag_reject_s: 5,
             allow_engine_managed_exits: false, stop_limit_offset_pct: 2, gap_slippage_alert_pct: 1,
             flatten_reprice_s: 10, flatten_limit_offset_pct: 1, flatten_max_attempts: 5 }
overrides: { crypto: { entry_sessions: [continuous] },
    <asset_class or instrument_id>: { <any key, e.g. max_adv_participation_pct> } }
broker:    { broker_rate_budget_pct: 50, fills_lookback_s: 3600,
    maintenance_entry_block_min: 15, exit_refresh_before_gtc_expiry_d: 5 }  # meanings in the broker section
broker_account_policy: { account_ref, expected: { ... }, verified_by, check_at: [startup,
    daily], on_mismatch: halt }
  # paper and live only; shape is the broker section's BrokerAccountPolicy (it has no mode
  # field; mode is the file's mode)
```

### RiskLimits loader rules

*config*

```yaml
# Added by this section: est_cost_bps, max_total_open_risk_pct, max_evidence_ids, order_rate_kill_per_minute,
#   order_ack_timeout_s, decision_timeout_ms, allow_engine_managed_exits,
#   gap_slippage_alert_pct, stop_limit_offset_pct,
#   journal_ack_timeout_ms, journal_lag_reject_s, recon_cash_tolerance_pct, mark_interval_s,
#   max_entry_lifetime_d, flatten_*,
#   pricing_profile
# Added by the broker section: broker.broker_rate_budget_pct, broker.fills_lookback_s,
# broker.maintenance_entry_block_min,
#   broker.exit_refresh_before_gtc_expiry_d, and broker_account_policy (required when mode is
#   paper or live, refused when
#   mode is replay).
# adv_lookback_d is not in this file: the market adapter config owns it, and the liquidity check uses
#   PriceCheck.adv_quantity, computed over PriceCheck.adv_lookback_d.
# max_clock_skew_ms (1000) is the contract's shared OTHER PARAMETERS value; risk reads it and
# does not redefine it.
# journal_heartbeat_s (5) is a journal parameter; risk reads it and does not redefine it.
# mode must equal the session's Scoped.mode at startup; otherwise the file is refused and the
# session does not start.
#   Live floors apply when mode is live. The bar-only floors apply only when pricing_profile is
#   bar_only (replay only).
# mode replay: allowed_instruments must be [], else refused.
# Overrides are tighten-only; an entry_sessions override replaces the list (crypto venues are
# only continuous).
# Rejected: unknown keys, out-of-range values, any override looser than global,
#   max_total_open_risk_pct >= max_drawdown_pct, max_open_risk_per_event_pct > max_total_open_risk_pct,
#   and 'option' in allowed_asset_classes (until exercise and
#   assignment are designed).
# Live floors: a live file with require_stop false or allow_stop_widen true is refused.
# pricing_profile is required when mode is replay and refused otherwise. At startup the loader
# refuses a replay file
#   whose pricing_profile differs from ReplaySessionConfig.pricing. max_price_age_s >=
#   quote_keepalive_s + 30 always.
#   With pricing_profile bar_only, also max_price_age_s >= bar_only_floor_s (180) and stale_feed_halt_s >=
#   2 x bar_only_floor_s (360); bar_only_floor_s is a contract OTHER PARAMETERS value. In every file
#   stale_feed_flatten_s > stale_feed_halt_s. A file that fails any floor is refused and the
#   session does not start.
#   Paper and live require quotes.
# A refused file keeps the previous version and alerts. agent_registry edits are operator
# config.change actions.
```

### BrokerAdapter

*api*

```ts
// BrokerAdapter, BrokerCapabilities, BrokerEvent and BrokerRejectCode are defined once, in the
// broker section.
// Risk is the only caller and holds the only credentials. Risk's SimBroker implements the same
// interface in replay,
// and in paper when there is no broker sandbox. The adapter is chosen once from Scoped.mode at startup.
```

### SimBroker fill rule and replay timers

*api*

```ts
// SimBroker implements BrokerAdapter in replay (and in paper without a broker sandbox). FILL RULE:
// An order that results from an agent intent fills only against bars or quotes whose interval
// starts at or after
//   intent.created_at + replay_run_latency_s;
// an order risk originates itself (exit legs, exit resizes, flatten, max_holding close) only
// against intervals
//   starting at or after its submit time;
// limits fill on trade-through;
// a gapped stop fills at the first price beyond the stop;
// a bar spanning both stop and target fills the stop first;
// fill qty <= bar volume x sim_max_bar_participation_pct / 100 (default 10);
// sim_slippage_bps adverse on market and stop fills;
// no fills while the venue is halted or closed;
// Mode: replay_run_latency_s applies only in replay. In paper (SimBroker on live data) and in
// the paper and live
//   shadow, every order, whether from an intent or originated by risk, fills only against
//   intervals starting at or
//   after its submit time; all other FILL RULE terms are unchanged.
// deterministic for the same session inputs. Configurable fee model.
// replay_run_latency_s (contract OTHER PARAMETERS) is fixed per session in ReplaySessionConfig.
// In replay, risk registers its timers (expires_at, max-holding deadlines, split ex_date timers, mark and
//   reconciliation timers) with the store's replay feeder, which owns the replay clock.
// After each replay step, once the SimBroker has matched the released market rows and risk has written every
//   resulting account row to the store (known_at = the current clock), risk sends
//   SimStepAck { Scoped, clock_at, account_rows_written } to the store's replay feeder on store-risk.
//   The feeder does not advance the clock before it arrives.
```

### Order and Bracket machines

*record*

```text
Order:    new -> submitted -> accepted -> partially_filled -> filled
          accepted|partially_filled -> pending_cancel -> cancelled | filled (a fill during cancel wins)
          submitted -> rejected; accepted|partially_filled -> expired
          any non-terminal -> unknown (no ack in order_ack_timeout_s, or disconnect);
          unknown leaves only via getOrder or reconciliation, never by a blind resend
Unknown-order rule: resend under the same client_order_id only if BrokerCapabilities.client_order_id.supported is true,
          or if getOrder returns not_found on two reads order_ack_timeout_s apart. Otherwise the
              order stays unknown until reconciliation.
Bracket:  pending (decision written) -> submitted (entry sent after the journal acks order.pending_send)
          -> working (entry accepted)
          pending -> cancelled (no journal ack within journal_ack_timeout_ms; order.not_sent journaled later)
          working -> open (filled_quantity > 0 and exits live for it;
              flatten with close_reason protection_failure
            if not within exit_placement_timeout_s)
          open -> closing (exit leg filling, or close/flatten sent) -> closed (close_reason set)
          open -> closing at holding_deadline = first fill + max_holding_period_d, or at
            Instrument.expiry - force_close_before_expiry_d (close_reason max_holding)
          working -> cancelled (no fill by expires_at, or entry cancelled on a state change);
              submitted -> rejected
          any -> reconciling (broker state unknown) -> state derived from broker
```

### RiskState machine and kill triggers

*record*

```text
RiskState: normal -> reduce_only | halted | flattening; reduce_only -> halted | flattening;
          halted -> flattening -> halted. Entering any non-normal state cancels all working entries at once.
          Automatic moves only go stricter; moves back are journaled operator actions, except
          daily-loss reduce_only, which clears at daily_reset_at.
Kill trigger      condition                                                                    action
daily_loss        equity - start_of_day_equity <= -(max_daily_loss_pct / 100) x start_of_day_equity  reduce_only
drawdown          (high_water_mark - equity) / high_water_mark x 100 >= max_drawdown_pct       flatten_and_halt
                  daily_loss and drawdown act only once confirmed: broker getBalances() equity also breaches,
                  or two consecutive clean marks mark_interval_s apart breach
stale_feed        seconds since SourceHealth(market).last_known_at (the newest quote.snapshot or bar.1m row;
                  connection heartbeats never advance it) while expected_now
                  >= stale_feed_halt_s                                                         halt
                  >= stale_feed_flatten_s                                                      flatten_and_halt
                  if no SourceHealth or PriceCheck reply arrives for 3 x health_heartbeat_s (30 s),
                  treat market as stale from the last reply
recon_mismatch    qty diff > recon_qty_tolerance not exactly explained by a structured corporate-action      halt
                  observation; unknown_order; a fill with no matching client_order_id (recorded as diff
                  kind unknown_order);
                      an unexplained cash diff > recon_cash_tolerance_pct (0.05 = 0.05%) of equity;
                  or a broker margin_call or liquidation notice (details.notice = margin_call|liquidation);
                      or a position
                  overshoot or sign flip detected on a fill (the excess is closed at once on the protect lane,
                      then risk halts)
                  Missed fills from listFills and exactly explained corporate-action qty diffs
                      are adopted (adopt_broker),
                      not a trigger.
broker_rejects    max_consecutive_broker_rejects in a row, or at once on a throttled protect-lane   halt
                  request (BROKER_RATE_LIMITED on lane protect, or a protect-lane request not sent within
                  exit_placement_timeout_s because of the rate budget; details.kind = protect_lane_throttled)
broker_auth       a BROKER_AUTH reject or error, or a broker alert of an unexpected login or new API key  halt
broker_disconnect no stream message or heartbeat for broker_disconnect_halt_s                  halt
order_rate        normal-lane order submissions per minute (entry legs of open and add, including   halt
                  resends) > order_rate_kill_per_minute;
                      lanes are defined only by the broker section's lane table
outbox_failure    the local write-ahead outbox fails to fsync                                  halt
                  Every intent is rejected and no entry order is sent. Still sent,
                      without the local fsync: every
                  protect-lane action in the broker lane table (cancels of working entries,
                      exit placement and resize,
                  protection_failure closes, the overshoot close,
                      max_holding and force_close_before_expiry closes, and
                  flatten); agent-initiated close and reduce are not sent, because all intents are rejected.
                  Each one is first appended directly to the journal;
                      risk waits at most journal_ack_timeout_ms (500)
                  for the ack and then sends it whether or not the ack arrived. It is kept in an in-memory protect log
                  that ships to the journal as order.sent when it can. client_order_id = hash(bracket_id,
                      leg, attempt)
                  is deterministic, so startup reconciliation recovers these orders. The KillSwitchEvent and
                  account.risk_state are written directly to the journal and store when possible,
                      and the operator is alerted.
manual            operator command, journaled                                                  any action
```

### AccountEvent and risk_state snapshot

*record*

```ts
// Payload of account.order|fill|bracket|position|risk_state Observations (source 'account') on risk-store.
AccountEvent.agent_id?
  // set by risk from the originating intent's agent_id on order|fill|bracket|position rows;
  // omitted on account.risk_state rows. The store filters get_account on it.
AccountEvent.event?: partially_filled | filled | stop_hit | target_hit | closed | expired
    | cancelled | rejected
  // Set by risk; order_event conditions match only on it. Empty on every row not listed below.
  entry-leg Order partially_filled                                  -> partially_filled
  entry-leg Order filled                                            -> filled
  Bracket closed, close_reason stop                                 -> stop_hit
  Bracket closed, close_reason target                               -> target_hit
  Bracket closed, close_reason agent_close|max_holding|kill_switch|protection_failure -> closed
  Bracket cancelled, close_reason expired                           -> expired
  Bracket cancelled, any other reason                               -> cancelled
  Bracket rejected                                                  -> rejected
AccountEvent.state_change?: { from, to }   // RiskState['state'] values; account.risk_state rows only
  // Set on the row written when RiskState.state changes (automatic moves, operator clears, the daily_reset_at
  //   auto-clear); omitted on heartbeat rows after reconciliations with no state change. Ushko's risk_notice
  //   system subscriptions match on state_change.to.
// AccountEvent.snapshot is OrderView | FillView | Bracket | PositionView | RiskState (contract
// Account views), so
//   broker_order_id, broker_fill_id and account_ref never leave risk except to the journal.
account.risk_state snapshot = the full RiskState record with its own field names:
  { Scoped, state, base_currency, equity, start_of_day_equity, high_water_mark, daily_pnl, drawdown_pct,
    gross_exposure, net_exposure,
    remaining_daily_loss     = max(0, max_daily_loss_pct / 100 x start_of_day_equity + daily_pnl),
    remaining_gross_exposure = max(0, max_gross_exposure_pct / 100 x equity - gross_exposure),
    limits_version, reason?, changed_at, changed_by }
  // Written after every reconciliation (every recon_interval_s) even if nothing changed: the
  // account heartbeat
  //   behind the store's account SourceHealth. Ushko copies remaining_* and limits_version into risk_view.
```

## Failure modes

| What breaks | How we notice | What happens |
|---|---|---|
| An entry or exit leg fills only partially. | A Fill leaves `Order.filled_quantity` below `quantity`, and `Bracket.filled_quantity` changes. | The bracket goes to `open` as soon as exits cover the filled quantity. Exit legs always equal the filled quantity: native brackets do this themselves; otherwise risk resizes stop and target after each fill, and a partial target fill shrinks the stop by the same amount. The unfilled entry remainder is cancelled at `expires_at` or on any state change out of normal. |
| The broker rejects the stop leg, or it is not live in time. | The stop order's status is `rejected`, or it is not accepted within `exit_placement_timeout_s` of the entry fill. | Retry once at the same stop price, never wider. If the retry fails or the last price is already through the stop, close the filled quantity at once with `close_reason` `protection_failure` (event closed). The rejection counts toward `max_consecutive_broker_rejects`. |
| Price gaps through the stop (overnight, trading halt, news, stops that do not trigger outside the regular session). | The stop's fill is worse than `stop_price` by more than `gap_slippage_alert_pct` (\|fill - `stop_price`\| / `stop_price` x 100); this threshold is alert only. | Accept the fill, alert, and journal planned versus realized loss; `daily_pnl` and `drawdown_pct` update at once and may trip `reduce_only` or `flatten_and_halt`. Realized versus planned risk feeds the promotion report. |
| A stop-limit leg (venues that offer only stop-limit) triggers but does not fill. | The leg stays triggered and unfilled longer than `exit_placement_timeout_s`. | Alert the operator; the gap risk was already flagged on the bracket. The limit price was set `stop_limit_offset_pct` beyond the trigger, and the position is handled by the flatten procedure if the operator or a kill trigger calls for it. |
| Both exit legs fill, or a stop and a close fill together, and the position overshoots or reverses. | After a fill, the broker position's sign flips or its size exceeds the sum of open bracket quantities for that instrument. | Send a close for exactly the overshoot quantity at once (market, or marketable limit where market is not allowed), raise `recon_mismatch` (halt) and alert. This is why non-native exits are resized after every fill and stop changes prefer atomic replace. |
| Duplicate submission (agent retry, network retry, ack timeout). | A repeated `idempotency_key`, a broker duplicate-`client_order_id` error, or no ack within `order_ack_timeout_s`. | A repeated key with the same payload hash returns the original `RiskDecision`; a different payload hash gets `IDEMPOTENCY_CONFLICT` and changes nothing. An unacknowledged order goes to `unknown` and is looked up with `getOrder` by `client_order_id`; it is resent under the same id only per the unknown-order rule (`BrokerCapabilities.client_order_id.supported`, or getOrder `not_found` on two reads `order_ack_timeout_s` apart), and `attempt` increments only after a confirmed reject or cancel. |
| The broker cancels or alters resting exits (corporate action, GTC lifetime limit, venue rule), or a split changes the position quantity. | An exit leg turns `cancelled` or `expired` without a risk-initiated cancel, reconciliation reports `missing_order`, or a quantity diff appears. | Re-place the missing exit at once at its last price; if price is already through it or the re-place fails, close with `close_reason` `protection_failure`; a successful re-place writes an `account.bracket` row with no event and alerts the operator. A quantity diff is adopted automatically (`adopt_broker`, journaled, with stop and target prices rescaled by the same ratio) only if a structured corporate-action observation in the store explains it exactly; any other diff above `recon_qty_tolerance` raises `recon_mismatch` (halt). For a split, the Splits decision applies: marks stop at 00:00 on `ex_date`, and risk adopts the broker's adjusted quantity and rescales the bracket. |
| Equity changes for reasons other than trading (deposit, withdrawal, fee, interest). | Reconciliation finds a cash diff above `recon_cash_tolerance_pct` of equity not explained by fills and fees. | Halt via `recon_mismatch`. The operator journals the cash flow; `start_of_day_equity` and `high_water_mark` are adjusted by it before the halt is cleared, so a withdrawal is not read as a loss and a deposit cannot mask one. |
| A suspect print would move marks enough to trip `daily_loss` or drawdown. | A mark breaches a `daily_loss` or drawdown threshold, or the `PriceCheck` price has quality other than ok. | Prices whose quality is not ok are never used for marks and never update `high_water_mark`. The trigger acts only when broker `getBalances()` equity also breaches or two consecutive clean marks `mark_interval_s` apart breach. |
| The broker connection is lost. | `health().connected` is false, or no stream message or heartbeat for `broker_disconnect_halt_s`. | While disconnected or reconciling, open and add are rejected with `BROKER_UNAVAILABLE`. After `broker_disconnect_halt_s` a `broker_disconnect` `KillSwitchEvent` halts and rejects new intents while broker-held exits keep protecting positions. On reconnect, brackets go to `reconciling` and a full reconciliation, including `listFills(since, cursor)`, runs before any order is sent; the operator clears the halt. |
| The store is unreachable, or the market feed goes quiet. | No `SourceHealth` or `PriceCheck` reply for 3 x `health_heartbeat_s` (30 s), or `SourceHealth(market).last_known_at` stops advancing while `expected_now`. | Market is treated as stale from the last reply; the `stale_feed` trigger halts at `stale_feed_halt_s` and flattens at `stale_feed_flatten_s`, and open and add get `PRICE_STALE`. Equity for `daily_loss` and drawdown comes from broker `getBalances()` on each `recon_interval_s` until the store returns. |
| One held instrument's price goes stale while the market source is healthy. | Its `PriceCheck` stays stale longer than `stale_feed_halt_s` while its venue is open or continuous and `SourceHealth(market)` is ok. | Alert the operator and block entries on that instrument; do not halt. Its broker-held exits keep protecting the position. |
| A flatten has no usable reference price. | The venue does not accept a market order in the current session, `PriceCheck.ref` is stale, and `getQuote(instrument_id)` returns none. | Keep the stop resting, send no limit, and alert the operator. If the venue is closed, the flatten is queued for the next open with the stop resting. |
| Clocks disagree between hosts or with the broker. | `health().clock_skew_ms`, measured from `broker_ts` on heartbeats and acks, exceeds `max_clock_skew_ms` (contract value), or the session clock's NTP offset does. | Reject open and add with `CLOCK_SKEW`, because price age and intent age can no longer be trusted, and alert. Resting exits, reduce, close, `cancel_entry` and `modify_exits` are unaffected. Replay is immune because its clock is simulated. |
| A forged, replayed or misdirected intent (compromised agent host, model writing another agent's ids). | `RunGrant` signature invalid, past `not_after`, or not matching the intent's identity fields; `agent_version` not cleared for the mode; or the intent's instrument differs from the thesis's instrument. | Reject with `RUN_NOT_ACTIVE`, `AGENT_NOT_CLEARED` or `THESIS_INSTRUMENT_MISMATCH`, journal the attempt and alert the operator. Repeated failures from one agent host in `max_intents_per_agent_per_hour` count toward the intent rate limit. A host holding a valid grant can still submit within-limits intents on its thesis until `not_after`; the hard limits bound that. |
| The journal is unreachable. | No ack for an `order.pending_send` within `journal_ack_timeout_ms`, or outbox shipping lag exceeds `journal_lag_reject_s`. | The unacked entry is not sent and `order.not_sent` is journaled when the journal returns. New intents are rejected with `JOURNAL_UNAVAILABLE`. Risk-reducing actions (exit placement, cancels, reduce, close, flatten) are still sent straight after the local fsync and ship in order when the journal returns. If the local outbox itself cannot fsync, raise a `KillSwitchEvent` with trigger `outbox_failure` (halt) and follow the `outbox_failure` row: no entry orders and no intents, but every protect-lane action in the broker lane table (cancels of working entries, exit placement and resize, `protection_failure` closes, the overshoot close, `max_holding` and `force_close_before_expiry` closes, and flatten) is still sent without the fsync; agent-initiated close and reduce are not sent, because all intents are rejected. |
| The risk engine crashes or restarts. | A supervisor restart, or the outbox tail shows decisions or orders with no final broker status. | Rebuild state from the outbox, journal and persisted `RiskState`, reject intents until a startup reconciliation passes, and resolve each `unknown` order by `client_order_id`. Entries whose `order.pending_send` was never acked are not sent. Place exits for any open bracket missing them, or flatten it. After an `outbox_failure` the outbox may lack protect-lane orders. Startup reconciliation matches broker orders and fills by recomputing hash(`bracket_id`, leg, attempt) for known brackets and adopts them as risk's own; they are not unknown orders. The halt stays until an operator clears it. |
| The world-events source is stale or down, or an event in the intent's set is not confirmed, while an agent wants to add risk. | `SourceHealth(events)` is not ok on `store-risk`, or `EvidenceLookup` returns an event that is not `confirmed` or is unknown. | Reject opens and adds with an event set (`EVENT_UNCONFIRMED`). reduce, close, `cancel_entry` and `modify_exits` are unaffected, and positions keep their broker-held exits. Stale events never trip the kill switch. |
| A working entry's event is disputed or retracted and no run acts. | The lookup on the mark timer returns a status other than `confirmed` for an event in the thesis's set. | Cancel the entry on the protect lane and journal it; its order event wakes the agent. Open positions keep their broker-held exits. |

## Build order

1. Limits config loader (strict schema, tighten-only overrides, `limits_version` hash, agent registry, the `max_total_open_risk_pct` &lt; `max_drawdown_pct` check, the live floors, the `pricing_profile` floors, the replay `allowed_instruments` [] rule and the `broker_account_policy` mode rule) and the pure pre-trade pipeline, with table-driven tests for every check and reject code, including a test that a replay-only `agent_version` is rejected in paper and live, and a `wind_down` version gets only reduce, close, `cancel_entry` and stop-tightening `modify_exits`.
2. Table-driven tests of every *_pct formula risk owns, at the boundary value, one Dec step below and one above: `max_position_notional_pct` (|position qty after the intent| x `PriceCheck.ref` x multiplier x 100 / equity &lt;= `max_position_notional_pct`); `max_risk_per_trade_pct` ((qty x |entry - stop| x multiplier + qty x entry x multiplier x `est_cost_bps` / 1e4) x 100 / equity &lt;= `max_risk_per_trade_pct`); `max_gross_exposure_pct` ((sum of |position notionals| + sum of |working entry notionals|) x 100 / equity &lt;= `max_gross_exposure_pct`); `max_net_exposure_pct`; `max_total_open_risk_pct`; `max_open_risk_per_event_pct` (event usage from entry to stop plus realized loss x 100 / equity &lt;= `max_open_risk_per_event_pct`); `max_daily_loss_pct` (`daily_loss` trigger); `max_drawdown_pct` (drawdown trigger and the `drawdown_pct` field); `max_entry_deviation_pct`; `max_stop_distance_pct`; `max_adv_participation_pct`; `recon_cash_tolerance_pct`; `gap_slippage_alert_pct` (|fill - `stop_price`| / `stop_price` x 100 &gt; `gap_slippage_alert_pct` raises the alert); `stop_limit_offset_pct` (sell stop-limit limit = trigger x (1 - `stop_limit_offset_pct` / 100), buy = trigger x (1 + `stop_limit_offset_pct` / 100), then derived-price rounding); `flatten_limit_offset_pct` (sell limit = ref x (1 - `flatten_limit_offset_pct` / 100), buy = ref x (1 + `flatten_limit_offset_pct` / 100)); `remaining_daily_loss`; `remaining_gross_exposure`; `Position.unrealized_pct`; and the `SimBroker`'s `sim_max_bar_participation_pct` (fill qty &lt;= bar volume x `sim_max_bar_participation_pct` / 100).
3. `RunGrant` verification and the authenticated `submit_intent` endpoint, matching the contract's `RunGrant` fields, before any order path exists.
4. Local write-ahead outbox with journal-ack gating of entry legs and the journal shipper, then `SimBroker` applying the FILL RULE with risk's timers registered with the store's replay feeder, the Order and Bracket state machines, and AccountEvents (event set, broker ids omitted) to the store, run end to end in replay.
5. `RiskState` with clean marks and confirmed loss triggers, kill switch triggers, state-change entry cancels, flatten, close and reduce procedures and reconciliation, tested by fault injection: dropped stream, rejected stop, duplicate ack, double exit fill, gapped bar, split, split where the broker adjusts late (marks stay off until adoption), unannounced split (no mark, `recon_mismatch`), cash change, skewed clock, killed process, journal ack timeout, store outage, suspect print, stale held instrument, flatten with no reference, outbox fsync failure with a working entry on a venue without native brackets.
6. Credential isolation (dedicated host in paper and live, separate OS account only in replay, OS secret store) and operator controls (clear, manual kill, flatten, cash flow entry), built before any broker key exists.
7. First broker sandbox adapter for paper, with its `BrokerCapabilities` (`per_asset_class.<asset_class>.native_bracket`, `.native_oco` and `.tif`) choosing between native brackets and on-fill exits and between GTD and day entry TIF.
8. Live adapter on a dedicated account, enabled per (`agent_id`, `agent_version`) through the agent registry's live cleared list only after the paper gates pass, with `allowed_instruments` empty until the operator sets it.

## Candidates to evaluate

- **Interactive Brokers TWS API**: Multi-asset (equities, futures, FX). Supports bracket and OCA orders and a paper account; requires a local TWS or IB Gateway process that must stay logged in, which needs supervision. Evaluate client order id handling and reconnect behaviour.
- **Alpaca Trading API**: US equities and crypto with a paper environment. Its API reference lists bracket, OCO and OTO order classes for equities only; crypto accepts simple orders, so crypto would need the on-fill exit path. Evaluate stop behaviour outside regular hours.
- **Charles Schwab Trader API**: US equities. Third-party client libraries report that its OAuth refresh token needs an interactive login about weekly, which conflicts with unattended operation; confirm with Schwab's own docs before choosing it.
- **Coinbase Advanced Trade API**: Crypto. Order creation supports an attached take-profit/stop-loss configuration (`trigger_bracket_gtc`). Evaluate whether it rests server-side, how it sizes on partial fills, and client order id dedupe.
- **Kraken API**: Crypto. Evaluate stop-loss, take-profit and conditional-close order support and whether they rest server-side; if not, the on-fill or engine-managed exit path is needed.
- **CCXT**: Unified crypto exchange library for adapters. Verify stop-order, OCO and client-order-id support per exchange rather than trusting the unified surface.
- **NautilusTrader**: Open-source trading engine with order state machines, reconciliation and backtest-live parity. Evaluate it as a base for this node or as a reference design.
- **Windows DPAPI / Credential Manager, HashiCorp Vault**: Secret stores for broker keys and the `RunGrant` verification key. DPAPI fits a single dedicated Windows risk host; Vault fits if more than one host needs the secrets.

## Open questions

- Which broker and asset class come first? Native bracket support decides whether the on-fill exit path is needed on day one.
- `RunGrant` fields and lifecycle are now fixed in the contract. Who holds ushko's signing key, and how is `key_id` rotated without rejecting runs in flight?
- Should evidence be limited to observation ids that appeared in the run's `ContextPack` or QueryResults? That stops cited-but-unseen ids but needs the run's query log available to risk.
- Should `max_risk_per_trade_pct` include an overnight gap allowance (size on the larger of stop distance and a `gap_haircut_pct`) for positions held across sessions or scheduled events?
- US equity account rules (pattern-day-trader limits on margin accounts, settled-cash rules on cash accounts) surface today only as broker rejects or buying power. Do we model them as explicit checks once the broker and account type are chosen?
- Is concentration limited only per instrument, or do we need sector or correlation-group limits? Those need a classification dataset in the store.
- Who may clear a halt, journal cash flows or change limits, and how does the operator console authenticate them? Is one operator enough for live, or is a two-person rule needed?
- Should a `broker_disconnect` halt clear automatically after a clean reconnect and reconciliation? The contract currently requires an operator, which makes short outages costly.
