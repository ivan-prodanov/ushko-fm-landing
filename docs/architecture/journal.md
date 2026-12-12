# Journal and replay

**Deterministic code** · Append-only, hash-chained record of every input, decision and fill; starts replay and promotion.

The journal is the append-only, hash-chained record of what ushko, agents and risk saw, decided and did. Every entry is linked to one trade by `thesis_id`. It also starts replay sessions, which run the unchanged code on the clock owned by the store's replay feeder, specifies the `SimBroker` fill model that risk runs, and computes the reports whose gate results the operator uses to promote an `agent_version` from replay to paper to live. It sits beside the trading path, not on it: apart from risk waiting for its write-ahead ack, no component reads the journal before it acts. With no human approving trades, this record is how a trade is explained afterwards.

[← System design overview](../architecture.md)

## Responsibilities

- Accept `JournalEntry` appends on `ushko-journal`, `agents-journal` and `risk-journal`. The producer assigns `entry_id` and `producer_seq`. The single writer assigns seq, `recorded_at`, `prev_hash` and hash, and acks only after fsync.
- Make appends idempotent on (`producer_id`, `session_id`, `producer_seq`). A resent entry gets its original ack with duplicate = true, so a timed-out write-ahead retry can never create two entries.
- Record the whole decision path: subscriptions, condition fires, wakes, context packs, agent runs, every LLM call and tool call, intents, risk decisions, orders, brackets, fills, positions, daily marks, risk states, kill switch events, reconciliations, config changes and operator actions.
- Hold an authoritative copy of each intent. Risk journals the `OrderIntent` exactly as it received it (`intent.received`), so the record of what was submitted does not depend on an agent host's outbox.
- Accept agent-side entries only from the agent harness wrapper, which is deterministic code. The model never composes journal entries, and `agent_version` is stamped by the harness from its loaded config, never taken from model output.
- Stay off the decision path. Ushko, agents and risk never read the journal to decide anything, and there is no journal-to-ushko or journal-to-agents edge. `ContextPack.prior_reasoning.summary` comes from `end_run.reasoning_summary`, stored by ushko on the Thesis, not from the journal.
- Treat stored text as untrusted. Untrusted excerpts, rationales and LLM outputs are stored as blobs, shown on dashboards only as escaped plain text, and never passed to an LLM unless fenced and labelled.
- For text whose licence has `llm_allowed` false or `store_full_text` false, the journal stores only the sha256 hash, not the blob.
- Record session lifecycle. `session.started` holds mode, `code_version`, `limits_version`, agent registry version, ushko params version, broker adapter and clock source. It also records pricing, `limits_version` and the limits file's `pricing_profile`, so the bar-only variant used is visible, and the session's `events_rules_version`, the live events `rules_version` and `registry_version`, with a flag when event rows with `pit_quality` estimated are read. `session.ended` holds the final head. A paper or live `session.started` from a dirty working tree is refused. Promotion compares drawdown gates with the `max_drawdown_pct` of the `limits_version` used in each session.
- The journal mints `session_id` in `session.started` (operator-initiated in paper and live; at replay start in replay). Every component reads `session_id` from that entry at startup and refuses records carrying any other `session_id`.
- Start replay sessions: write `session.started` with `ReplaySessionConfig`, one `session.started` per repeat, each carrying the batch's `replay_batch_id` and its `repeat_index`, and hand the config to the store's replay feeder, which owns the clock, and to risk's `SimBroker`.
- Specify the `SimBroker` fill model in `ReplaySessionConfig.sim_broker`. Risk implements it, and runs it as a shadow beside paper and live orders.
- Guard replay against look-ahead with canary observations, truncation-invariance runs and an offline evidence audit. Any violation makes the session ineligible for promotion.
- Compute StrategyReports and gate results per (`agent_id`, `agent_version`, mode) from journal entries only. Promotion and demotion are operator-journaled config changes; the journal never writes risk config.
- Serve read-only dashboard projections: open positions, pending subscriptions, recent wakes, risk state and kill switch history, per-thesis timelines and journal health. Each view shows its projection lag.
- Check integrity continuously: hash-chain verification, per-producer gap detection, clock offset measurement, determinism diffs, external anchoring of head hashes and shipping closed segments to a second host.
- Watch producer liveness: alert the operator when ushko or risk has sent no heartbeat for `producer_heartbeat_alert_s` (default 60) in paper and live.

## Inputs

| From | What |
|---|---|
| [Ushko](ushko.md) (ushko-journal) | Subscription snapshots on every status or version change, condition fires with `trigger_observation_ids`, Wake creation and each delivery transition, the `ContextPack` (structured fields inline, untrusted excerpts as blobs) with `pack_hash`, and `ushko.cursor` checkpoints every `ushko_cursor_checkpoint_s` (an ushko engine parameter, 60) and at clean shutdown. |
| [LLM agents](agents.md) (agents-journal) | Entries written by the agent harness wrapper: `AgentRun` started and ended, reasoning entries whose `entry_id` backs `Subscription.reasoning_ref`, and each `llm_call` { `model_id` (pinned snapshot, never an alias), `model_params`, input blob, output blob, `tokens_in`, `tokens_out`, `latency_ms`, `provider_request_id` }. Also each tool call: the `AsOfQuery` with returned observation refs and the truncated flag, subscribe, cancel, and `submit_intent` with the returned `decision_id`. |
| [Risk and execution](risk.md) (risk-journal) | `intent.received`, `RiskDecision`, and `order.pending_send` before any risk-increasing order is sent (write-ahead). Also `order.sent`, `order.update` and `order.not_sent`, Bracket transitions, Fill, Position on change plus `position.mark` at each trading-day close, `RiskState`, `KillSwitchEvent`, Reconciliation, and `config.change` for limits and the agent registry, plus `operator.action`. |
| operator (versioned config files; not a graph edge) | `PromotionGates`, `llm_price_table`, the simulated broker's `fee_model_ref`, `ReplaySessionConfig`, and the world-event `EventRulesConfig`, taxonomy map, publisher registry and code lists. Each one in use is journaled with its version in `session.started`, and changes are journaled as `config.change` with producer journal. |

## Outputs

| To | What |
|---|---|
| [Risk and execution](risk.md) (synchronous reply on risk-journal) | `JournalAck` { `entry_id`, `producer_seq`, seq, hash, `recorded_at`, duplicate } after the durable write. With no ack within `journal_ack_timeout_ms` (default 500), risk treats the journal as unavailable and rejects new intents. |
| [Ushko](ushko.md) and [LLM agents](agents.md) (reply on their journal edges) | A `JournalAck` per entry, so the producer's durable outbox can release it. Unacked entries are resent in `producer_seq` order. |
| operator dashboard (read-only) | Projections of open positions (with `last_reconciled_at` and recon status, since the broker is the source of truth), pending subscriptions, recent wakes, risk state and kill switch history, per-thesis timelines, and journal health (append lag, gaps, clock offset, anchor age). |
| operator | `StrategyReport` and GateResult per (`agent_id`, `agent_version`, mode), and alerts for gaps, chain breaks, clock offset, missing producer heartbeats, look-ahead, determinism failures and live gate breaches. |
| second host / object store (storage, not a node) | Closed segments every `journal_ship_interval_s` (default 300), and head anchors { `session_id`, seq, hash } every `journal_anchor_interval_s` (default 60), written to write-once storage. |

## Carried over from Ushko

- The activity log becomes the journal. It still records what happened and why, but entries are now hash-chained, keyed by `thesis_id` instead of ticket, and idempotent per `producer_seq`.
- The dashboard is extended rather than rebuilt. The wake and subscription views carry over, and panels for positions, risk state, the kill switch and journal health are added.
- Stored baselines for catch-up become journaled `known_at` cursor checkpoints, so restarts and replays resume from the same point and `catch_up` wakes show `late_by_ms`.
- The pre-armed safety-net deadline wake appears in the pending subscriptions view as each open position's next guaranteed review.

## Design decisions

1. Keep one log per session with one writer process. The hash is sha256(JCS(entry without hash)) under RFC 8785. `prev_hash` is a field inside the entry, so it is covered. The genesis `prev_hash` is 64 zeros.

   *Why:* A total order makes gaps cheap to detect. Hashing the canonical entry, rather than concatenating strings, removes ambiguity, and JCS gives the same bytes in any language. Dec values are strings and ints stay below 2^53, so JCS number handling cannot change them.

2. Producers assign `entry_id` (je_ ULID) and `producer_seq`. The writer assigns seq, `recorded_at`, `prev_hash` and hash.

   *Why:* An agent can pass its reasoning `entry_id` as `Subscription.reasoning_ref` before the journal acks. Ushko and agents therefore never block on the journal.

3. Split write-ahead by direction. Risk-increasing orders (entry legs of open and add) are sent only after the `order.pending_send` ack. Risk-reducing orders (exit placement after an entry fill, `cancel_entry`, reduce, close, flatten, kill switch) are written to risk's local fsynced outbox and sent at once, then flushed to the journal. On risk's `outbox_failure` (halt), risk still sends, without the local fsync, every protect-lane action in the broker lane table (cancels of working entries, exit placement and resize, `protection_failure` closes, the overshoot close, `max_holding` and `force_close_before_expiry` closes, and flatten); agent-initiated close and reduce are not sent, because all intents are rejected. Each is sent after a direct append to the journal that risk waits on for at most `journal_ack_timeout_ms` (500). Entries that miss it arrive later, as `order.sent` from risk's in-memory protect log or from startup reconciliation.

   *Why:* The contract says resting exits are unaffected by a journal outage. A flatten or a non-native exit placement within `exit_placement_timeout_s` must never wait for the journal.

4. If risk times out on an ack and gives up, it journals `order.not_sent` for that order once the journal is back. Retries reuse `producer_seq`, so a write that landed late returns its original ack.

   *Why:* Otherwise a `pending_send` with no outcome reads as an order that may have gone out. Reconciliation would have to guess.

5. Journal observations only as refs { `observation_id`, revision, `content_hash` }. Ushko journals `known_at` cursor checkpoints, not every observation it evaluates. Other records are full snapshots. Prompts, LLM outputs and context packs go to a content-addressed blob store. Sizes are capped at `max_entry_bytes` (default 256 KiB) and `max_blob_bytes` (default 4 MiB).

   *Why:* The store already keeps observations immutable and answers any `known_at` range. Snapshots avoid joins against mutable state. The caps stop an injected or runaway model output from filling the disk.

6. The store's replay feeder drives the clock: next = min(next observation `known_at`, earliest ushko or risk timer), held while any run is pending start or in flight, and advanced only after ushko's `StepAck` and risk's `SimStepAck` for the current step; `created_at` = clock at submit; latency is charged only by the `SimBroker` via `replay_run_latency_s`.

   *Why:* One clock owner drives the unchanged code in a fixed order, and holding the clock keeps an agent from seeing data that arrives while it is thinking. Charging latency in one place keeps replay from reacting faster than live without breaking the intent age check, since `received_at` equals `created_at`.

7. One fill rule (FILL RULE) applies in replay and in the paper and live shadow. An order that results from an agent intent fills only against bars or quotes whose interval starts at or after `intent.created_at` + `replay_run_latency_s`. An order risk originates itself (exit legs, exit resizes, flatten, `max_holding` close) fills only against intervals that start at or after its submit time. Limits fill on trade-through. A gapped stop fills at the first price beyond the stop. A bar that spans both stop and target fills the stop first. Fill qty &lt;= bar volume x `sim_max_bar_participation_pct` / 100 (default 10). `sim_slippage_bps` is applied adversely to market and stop fills. There are no fills while the venue is halted or closed. `replay_run_latency_s` is charged only in replay. In the paper and live shadow, and in paper with the `SimBroker`, every order fills only against intervals starting at or after its own submit time, because there `created_at` is the real submit time.

   *Why:* Checking `known_at` alone lets an order fill against prices printed before it existed, because a daily bar's high and low become known only at the close. Replay is already optimistic because the model may remember the period, so the fill model should not add to that; the shadow comparison in paper and live measures how wrong it is.

8. The simulated broker uses unadjusted prices and applies corporate actions as events. Splits rescale position quantity and resting order prices; cash dividends credit longs and debit shorts. Borrow cost, crypto funding, FX swap and futures margin and roll come from `fee_model_ref`.

   *Why:* Back-adjusted series put later information into earlier prices, and leaving out corporate actions gives wrong P&L and wrong stop behaviour.

9. Make replay deterministic. Replay ids come from a ULID generator seeded by (seed, simulated clock). Determinism is compared per producer stream in (`clock_at`, `producer_seq`) order, using a fingerprint that excludes `recorded_at`, seq, `prev_hash`, hash and `session_id`.

   *Why:* Random ULIDs, wall-clock receipt times and the global seq (arrival order across hosts) differ on every run, even when the logic is identical.

10. There are two replay modes. Recorded mode re-feeds agent outputs from a source session, which must itself be a replay session, and must reproduce ushko and risk fingerprints exactly. A thesis stops re-feeding at its first divergence, and the divergence is reported. `Live_llm` mode calls the model again and runs repeats (default 3).

   *Why:* LLM outputs cannot be reproduced, but changes to ushko code, risk code or limits need a deterministic before-and-after test. A live source session has real broker fills that the simulated broker cannot reproduce.

11. Compute reports and gates only from journal entries, and have each report store the journal heads it read. Promotion and demotion are operator-journaled `config.change` entries on risk's `agent_registry` in its versioned config, each citing the `report_id`. Demotion moves the `agent_version` from the mode's cleared list to its `wind_down` list. The journal never writes config, and nothing promotes automatically.

   *Why:* Limits and registry changes are operator-only under the contract. Live protection between reports comes from risk's own hard limits and kill switch, not from the journal.

12. The loader rejects a `PromotionGates` file in which any drawdown gate is &gt;= `max_drawdown_pct` of the `limits_version` used. Gate drawdown is computed on `capital_base` and equals account drawdown only when one agent runs on the account.

   *Why:* A drawdown gate at or above the hard limit can never be seen failing, because risk halts first. With several agents on one account, per-agent and account drawdown differ, so the basis must be stated.

13. Risk rejects intents from an (`agent_id`, `agent_version`) that is not cleared for the session mode, with reject code `AGENT_NOT_CLEARED`. From a `wind_down` version, risk admits only reduce, close, `cancel_entry` and stop-tightening `modify_exits`. `agent_id` is authenticated by the `RunGrant` that ushko mints at `start_run`. Promotion is an operator `config.change` on risk's `agent_registry` citing `report_id`.

   *Why:* Otherwise a harness could claim a cleared `agent_version`. Promotion is meaningless if it is not enforced at the risk engine.

14. Each report records which periods were used during development and how many `agent_versions` of the `agent_id` were tested on that period. Replay gates are evaluated on a holdout period no version was tuned on, and metrics are split at the model's training cutoff.

   *Why:* Trying many versions on one period selects for luck, and a model's memory of a period inflates results. Both are measurement controls, not strategy choices.

15. A change to the live world-events `rules_version` (fold code, taxonomy map or thresholds), the publisher registry or the code lists is journaled by the journal from operator config as `config.change`, and `session.started` records the `rules_version` and `registry_version` in use. Reports record `uses_events` and `events_rules_version`. `events_rules_version_match` applies only when `uses_events` is true: at both promotion stages it requires the report's rules to equal the next mode's, and `live_alert` raises it while a live strategy's rules differ.

   *Why:* A strategy promoted under one confirmation rule and run under another has not been tested, but a taxonomy change should not block strategies that never use events. The store has no journal edge, so the journal records these versions from the operator's config files, as it does for `PromotionGates`. Registry edits are point-in-time data stamped `registry_version` and need no new rules version.

## Interfaces

### JournalEntry (extended)

*record*

```ts
// Contract JournalEntry; [ext] = added by this section
JournalEntry {
  entry_id: "je_...";                    // assigned by producer
  seq: int;                              // assigned by writer; per session, gapless
  mode; session_id;                      // Scoped; session_id minted in session.started
  producer: "ushko"|"agents"|"risk"|"journal"; // [ext] journal: session, integrity, reports
  producer_id: string; producer_seq: int; // [ext] dedupe key with session_id
  type: string; ref_id: string;          // ref_id = id of the snapshotted record
  record: object;                        // full snapshot; observations only as ObservationRef
  blob_refs?: { name: string; sha256: hex; bytes: int; hash_only?: boolean }[];
    // [ext] hash_only: licence-restricted, no blob
  correlation_id: string;                // thesis_id; session_id when session-wide [ext]
  causation_id?: string;                 // id of the record that caused this one
  agent_id?: string; agent_version?: string; // [ext] report index
  clock_at: Ts;                          // producer's session clock
  recorded_at: Ts;                       // writer receipt (wall clock)
  schema_version: int;                   // [ext]
  prev_hash: hex;                        // 64 zeros at seq 0
  hash: hex;                             // sha256(JCS(entry without hash))
}
ObservationRef { observation_id; revision: int; content_hash: hex }
```

### Entry types

*config*

```yaml
ushko:   subscription.{created,updated,fired,expired,cancelled,suspended}
         wake.{created,delivery}  context_pack  ushko.cursor
agents:  agent_run.{started,ended}  llm_call  reasoning
         tool_call.{query,subscribe,cancel,submit_intent}
risk:    intent.received  risk_decision
         order.{pending_send,sent,update,not_sent}
         bracket  fill  position  position.mark
         risk_state  kill_switch  reconciliation
         config.change  operator.action
journal: session.{started,ended}  config.change
         journal.{gap,chain_break,clock_offset,anchor,rejected_entry}
         report  gate_result
// reasoning: producer agents; its entry_id backs Subscription.reasoning_ref
// order.pending_send: risk-increasing legs, acked before send
// order.sent: risk-reducing legs, sent first from risk's local outbox
```

### Append API

*api*

```text
append(req: {
  producer_id; session_id; producer_seq: int;
  entry: JournalEntry minus { seq, recorded_at, prev_hash, hash };
}) -> JournalAck | JournalError

JournalAck { entry_id; producer_seq; seq; hash; recorded_at: Ts; duplicate: boolean }
JournalError {
  producer_seq;
  code: "too_large" | "schema" | "secret_detected" | "disk_full"
      | "unavailable" | "session_closed" | "session_mismatch";
  retryable: boolean;
}
// Ack only after fsync. A repeated producer_seq returns the original ack.
// session_mismatch: session_id differs from the one minted in session.started.
// Rejected entries are logged as journal.rejected_entry with the payload sha256.

heartbeat(producer_id, clock_at) -> { journal_clock_at, healthy: boolean }
// Every journal_heartbeat_s (default 5). Risk uses `healthy` to reject
// intents early. Clock offset is estimated NTP-style from the round trip.
// Watchdog: in paper and live the journal alerts the operator when ushko or risk has sent no
// heartbeat for producer_heartbeat_alert_s (default 60).
```

### ReplaySessionConfig

*config*

```yaml
ReplaySessionConfig {
  // journaled in full in each repeat's session.started, together with that repeat's own minted
  // session_id; repeats in a batch differ only in repeat_index and session_id
  replay_batch_id: "rb_..."; repeat_index: int;
    // replay_batch_id: minted by the journal when the batch is requested; repeat_index:
    // 1..repeats
  agents: { agent_id; agent_version }[];
  period: { from: Ts; to: Ts }; holdout: boolean;
  dataset_cutoff: Ts;                    // only observations with ingested_at <= this
  pricing: "quotes" | "bar_only";
    // from the store's coverage check. bar_only needs a replay limits file with pricing_profile
    // bar_only (max_price_age_s >= bar_only_floor_s, stale_feed_halt_s >= 2 x
    // bar_only_floor_s), and the store raises that session's market stale_after_s to
    // bar_only_floor_s and down_after_s to 2 x bar_only_floor_s
  universe_rule: { kind: "index_membership" | "listing_filter" | "static_list"; params };
    // store evaluates as of each simulated date; includes later-delisted ids; static_list
    // (params.instrument_ids) is a hand-picked list: static_universe = true, cannot pass the
    // replay gate
  code_version: string;                  // git sha; clean tree required
  limits_version; ushko_params_version; promotion_gates_version;
  events_rules_version: string;
    // "live" (the recorded series) or a rules_version (a series re-derived offline); the
    // store serves event.state rows only from it
  agent_mode: "live_llm" | "recorded";
  source_session_id?: string;            // recorded only; must be a replay session
  repeats: 3;                            // live_llm only
  replay_run_latency_s: "paper_p90" | number; // fallback 90
  starting_equity: Dec; base_currency: string; seed: int; // seed also drives ids
  sim_broker: {                          // FILL RULE; risk's SimBroker implements it
    slippage_bps: 5;                     // = sim_slippage_bps; adverse on market and stop fills
    fill_after: interval_start >= created_at + replay_run_latency_s (intent orders) or submit (risk-originated orders);
      // replay only; the shadow fills from submit time
    limit_fill: "through"; same_bar_stop_and_target: "stop_first"; stop_gap: "first_price_beyond_stop";
      // limits: trade-through only
    max_bar_participation_pct = sim_max_bar_participation_pct (10); // qty <= volume x pct / 100
    native_brackets: boolean;            // false exercises exit_placement_timeout_s
    fee_model_ref: string;               // fees, borrow, funding, swap; versioned
    corporate_actions: "apply";          // unadjusted prices plus split/dividend events
  };
}
```

### StrategyReport

*record*

```ts
// Derived only from journal entries; the same heads give the same report.
StrategyReport {
  report_id: "rpt_...";                   // [ext] new id prefix
  agent_id; agent_version; mode; session_ids: string[]; replay_batch_id?: string;
    // replay: session_ids are the batch's repeats
  journal_heads: { session_id; seq: int; hash: hex }[];
  period: { from: Ts; to: Ts }; holdout: boolean; capital_base: Dec;
  versions_tested_on_period: int; model_cutoff?: Ts;
  net_return_pct; gross_return_pct;      // net = after fees, slippage, LLM cost
  max_drawdown_pct; daily_return_stdev_pct;  // on capital_base, from position.mark daily equity
  closed_theses: int; hit_rate_pct; avg_win; avg_loss;  // net, base currency
  net_return_ci95_pct: { low; high };    // bootstrap over closed theses
  pre_cutoff?: { net_return_pct; closed_theses }; post_cutoff?: { ... };
  avg_gross_exposure_pct; time_in_market_pct; turnover_x;
  exits: Record<close_reason, int>;
  agent_runs: int; intents: int; llm_cost; fees; cost_per_intent;
  rejection_rate_pct; resize_rate_pct; reject_codes: Record<string, int>;
  wake_to_intent_p50_s; wake_to_intent_p90_s;
  catch_up_wakes: int; dead_letter_wakes: int; kill_switch_events: int; wake_success_pct;
  fill_vs_sim_bps?: Dec;
    // paper/live: real fill vs shadow sim fill (shadow fills from submit time, no
    // replay_run_latency_s)
  replay_paper_gap_pct?: Dec; paper_live_gap_pct?: Dec; // |net_return_pct difference|
  static_universe: boolean;              // true if any session's universe_rule.kind is static_list
  bar_only_pricing: boolean;   // true when any session used pricing bar_only
  uses_events: boolean;        // any event.state leaf, or event.state rows seen in a pack or a query, or cited
  events_rules_version?: string;
    // the rules_version on every event.state row the sessions read; "mixed" when they differ
  events_pit_estimated: boolean;   // true when any session read event rows with pit_quality estimated
  integrity: { gaps: int; chain_ok: boolean; lookahead_violations: int; determinism: "pass"
      | "fail" | "n/a" };
  repeats?: { n: int; net_return_pct: { min; median; max } };
}
```

### PromotionGates

*config*

```yaml
// Example values only; the owner sets real thresholds. Not recommendations.
// The only definition of gates; scenarios cite keys by path. Per (agent_id, agent_version);
// a new agent_version starts at replay. A pass writes gate_result; only an operator config.change promotes.
// Loader rejects any drawdown gate >= max_drawdown_pct of the limits_version used (gates on capital_base).
PromotionGates {
  version: string;                       // journaled like limits
  replay_to_paper: {
    holdout_required: true; min_trading_days: 250; min_closed_theses: 30;
    repeats_required: 3;                 // every live_llm repeat must pass
    max_drawdown_pct: 8; min_net_return_ci95_low_pct: 0;
    max_rejection_rate_pct: 20; max_versions_tested_on_period: 10;
    lookahead_violations: 0; determinism: "pass"; integrity_gaps: 0;
    static_universe_allowed: false;      // a static_list universe_rule fails
    events_rules_version_match: true;
      // uses_events only: the report's events_rules_version = the rules paper runs; else n/a
  };
  paper_to_live: {
    min_trading_days: 20; min_closed_theses: 10; max_drawdown_pct: 6;
    max_rejection_rate_pct: 20; max_dead_letter_wakes: 0; max_unexplained_recon_mismatches: 0;
    max_abs_fill_vs_sim_bps: 10; min_wake_success_pct: 99; drills_passed_required: true;
    events_rules_version_match: true;    // uses_events only: = the rules live runs; else n/a
    max_replay_paper_gap_pct: 5;
      // |paper net_return_pct - replay re-run over the paper period's recorded data|
  };
  live_alert: {                          // alert the operator; risk limits still apply
    drawdown_pct: 5; rejection_rate_pct: 40; kill_switch_events_per_30d: 1; max_paper_live_gap_pct: 5;
    events_rules_version_match: true;
      // uses_events only: alert while the live events rules differ from the promoted report's
  };
}
```

## Failure modes

| What breaks | How we notice | What happens |
|---|---|---|
| The journal is unavailable or slow (process down, disk stall, network to the journal host lost). | An append or heartbeat gets no ack within `journal_ack_timeout_ms` (default 500), or the heartbeat reports healthy = false. Journal health turns red on the dashboard. | Risk rejects new intents with `JOURNAL_UNAVAILABLE`. Exits, cancels and flattens go out from risk's local outbox. Ushko and agents spool to their outboxes and flush in `producer_seq` order on recovery. Risk does not start a paper or live session until the journal is healthy. |
| Ack is lost after the write landed (ambiguous outcome). | Risk times out, then a retry with the same `producer_seq` returns duplicate = true, or recovery shows a `pending_send` with no outcome. | If risk abandoned the order, it journals `order.not_sent`. Reconciliation confirms the broker never received the `client_order_id`. Nothing is sent twice, because the broker dedupes on `client_order_id`. |
| A log gap: an entry is lost or arrives out of order. | A `producer_seq` is missing for (`producer_id`, `session_id`), found on append and by the verifier every `journal_verify_interval_s` (default 60). | Request a resend from the producer's outbox, which keeps entries for `outbox_retention_h` (default 72). If the entry cannot be recovered, write `journal.gap`, alert, and mark the session not promotable. An agent-side gap does not lose the order record, because risk holds `intent.received`. |
| The hash chain breaks because of corruption or a manual edit. | The verifier recomputes hashes at startup and on its schedule, and compares heads against the external anchors. | Keep appending on a new segment anchored to the last good hash, with a `journal.chain_break` entry. Keep the bad segment for forensics, restore from the shipped copy if it is intact, alert, and exclude the session from promotion. |
| The journal host or its disk is lost. | Heartbeats fail and the host does not come back within `journal_failover_s` (default 300). | Risk stays in reject-new-intents, and exits stay at the broker. The operator restores from shipped segments; entries after the last shipped segment are recovered from producer outboxes. The anchors show whether the restored chain is complete. |
| Clocks drift apart across hosts (agents run on several Windows PCs, where default time sync can be loose). | The heartbeat round trip estimates each producer's offset. `clock_offset_warn_ms` (default 250) and `clock_offset_alert_ms` (default 2000) are alert-only diagnostics: warn above the first, alert above the second. In paper and live, evidence rejections for observations that were not yet known are also a signal. | Order by seq, never by timestamp. Flag the affected entries, alert the operator, and mark that window's timing metrics as suspect. Entry blocking uses the contract's `max_clock_skew_ms` (1000), enforced by risk (`CLOCK_SKEW`), not the journal's offsets. Configure an explicit NTP source on every host and verify the measured offset, rather than assuming it. |
| A replay is not deterministic. | A recorded-mode replay with the same `code_version`, `dataset_cutoff`, seed and config gives a different ushko or risk fingerprint stream. The diff tool reports the first differing entry per producer. | Fail CI and block promotion for that `code_version`. Usual causes are wall-clock reads, unseeded ids or randomness, unordered map iteration, float math and races. A lint rule bans direct clock and RNG access outside the clock interface. |
| Look-ahead leaks into a replay. | A canary observation (`event_time` before the query time, `known_at` after it; only in replay test datasets, never in paper or live) appears in a `QueryResult`, `ContextPack` or evidence list. Other signals: a recorded-mode run cut at T does not reproduce every entry with `clock_at` &lt;= T, or the evidence audit finds a ref whose `known_at` is later than its entry's `clock_at`. | Mark the session invalid, block promotion of the affected `agent_versions`, and fail CI until the leaking path is fixed. |
| Backfilled data lacks vintages, so revised values appear as if first printed (fundamentals restatements, revised macro releases). | The report counts evidence refs from sources the store marks without vintage history. | Report the share in the `StrategyReport`, and exclude those sources from holdout gate runs if it is above `vintage_gap_max_pct` (default 0). Record the source for the store section to fix. |
| An oversized, malformed or secret-bearing entry, for example from an injected model output or a misconfigured harness. | Append checks schema, `max_entry_bytes` and `max_blob_bytes`, and runs a deterministic scanner for known credential formats. | Reject with `JournalError`, write `journal.rejected_entry` with the payload's sha256 only, and alert. Broker credentials exist only in risk and must never appear in any entry. |
| Storage runs out or a blob is lost. | Disk use goes above `journal_disk_warn_pct` (default 80), or a blob's sha256 does not match when it is read. | Alert. At `journal_disk_halt_pct` (default 95), refuse appends with `disk_full` rather than drop records; risk then rejects new intents. Never prune paper or live sessions automatically. |

## Build order

1. Journal writer, append API with idempotent acks, hash chain, verifier and producer outbox library.
2. Risk's write-ahead split: ack-before-send for risk-increasing legs, local outbox for risk-reducing ones, and `order.not_sent`. Test it by killing the journal during an entry and during a flatten.
3. `session.started` and `session.ended` records, segment shipping and head anchoring to a second host.
4. Dashboard projections for positions, subscriptions, wakes, risk and kill switch state, and journal health, extending Ushko's dashboard with escaped text rendering.
5. Session clock interface with seeded id generation, and the `ReplaySessionConfig` handoff to the store's replay feeder and risk's `SimBroker` (FILL RULE, corporate actions, `fee_model_ref`). Run `live_llm` mode first, then a recorded re-feed of that replay with the determinism diff.
6. Look-ahead suite in CI: canaries, recorded-mode truncation invariance and the offline evidence audit.
7. `StrategyReport`, `llm_price_table`, gate evaluation with the loader check that drawdown gates are below `max_drawdown_pct`, and risk's agent registry check (`AGENT_NOT_CLEARED`). Table-driven boundary tests for every *_pct comparison: max_* gates pass when value &lt;= the gate and min_* gates pass when value &gt;= the gate; `live_alert` *_pct thresholds alert when value &gt;= threshold; `vintage_gap_max_pct` excludes a source when its share x 100 &gt; `vintage_gap_max_pct`; `journal_disk_warn_pct` and `journal_disk_halt_pct` act when used x 100 / capacity &gt;= the value. Each is tested at, below and above the boundary.
8. Paper sessions with shadow simulated fills, to measure `fill_vs_sim_bps` before any `agent_version` goes live.

## Candidates to evaluate

- **SQLite (WAL mode)**: One file per session behind a single writer process on one host; do not put the file on a network share. Verify fsync behaviour on Windows with synchronous=FULL under load.
- **PostgreSQL**: An append-only table with UPDATE and DELETE revoked for the writer role. Fits if dashboards and report jobs query while it writes.
- **KurrentDB (formerly EventStoreDB)**: Append-only streams with subscriptions; renamed from EventStoreDB as of release 25.0. Weigh its operational cost against a plain database.
- **DuckDB over Parquet exports**: Reports across many replay sessions without loading the live journal.
- **S3-compatible object store with object lock (write-once)**: For blobs, shipped segments and head anchors. MinIO's community edition was reported in maintenance mode from December 2025, so check the current status of any self-hosted option before choosing one.
- **RFC 8785 JSON Canonicalization Scheme**: Canonical JSON so hashes match across languages. Check library support in the chosen stack.

## Open questions

- How long should paper and live journals and LLM blobs be kept, and does any record-keeping rule apply to this account type and jurisdiction?
- Should a clock offset above `clock_offset_alert_ms`, now an alert-only diagnostic, ever become a kill switch trigger (extending `KillSwitchEvent.trigger`), given that risk already blocks entries at `max_clock_skew_ms`?
- How should replay handle the model's memory of events after `as_of`? Options: restrict gate runs to periods after the model's training cutoff, mask instrument names and dates, or only report the pre- and post-cutoff split.
- Should risk enforce a per-agent loss limit (a risk-section change) so a failing live agent is cut automatically, rather than relying on `live_alert` and an operator demotion?
- How is `capital_base` attributed when several agents share one account: a fixed allocation per agent, or a share of equity?
- Which periods count as holdout, and who records that a period was used during development, so `versions_tested_on_period` is trustworthy?
