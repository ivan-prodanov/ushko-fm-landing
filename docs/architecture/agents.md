# Agents (LLM decision layer)

**LLM agents** · Read, reason, and propose order intents; never touch the broker.

The agents node is the only place an LLM runs. Ushko starts each run with a Wake and a `ContextPack`. The agent reads more data through as-of store queries, then ends by submitting zero or more OrderIntents, adjusting its subscriptions and leaving a note for its next run. A thin deterministic harness around the model owns everything that must be exact: the closed tool set, identity and idempotency fields, evidence tracking, pre-flight checks, budgets and the trace. Agents hold no credentials and never reach the broker. Harness checks are advisory. The enforced bound is risk's hard limits plus its thesis-instrument binding: a steered run can submit only intents on its thesis instrument that pass every risk limit.

[← System design overview](../architecture.md)

## Responsibilities

- Accept the wake trigger (a Multica wakeup in paper and live, the in-process launcher in replay) and call `start_run`(`wake_id`, `agent_run_id`, `agent_version`) to get the `ContextPack`, `RunGrant` and attempt number. End at once when ushko answers duplicate: true (the current attempt is already claimed). Ushko's (`agent_id`, `thesis_id`) lock keeps one run per thesis, and the runner closes every run with `end_run` (completed, failed or timeout).
- Render the pack with a fixed, versioned template (`render_template_version` is part of `agent_version`). Static system and strategy prompts come first so they can be cached. Then come the trigger, `late_by_ms`, position, open brackets, `risk_view`, source health and structured observations. Untrusted excerpts come last, exactly as the store fenced them; the harness never re-fences them. `event.state` rows are rendered as structured rows labelled 'derived from untrusted reports', with `status`, `confirmations` and `first_reported_at` shown.
- Fence any string field inside a structured payload that is longer than `structured_string_max_chars` (default 64), using the store's fence routine, because vendor text such as headlines can hide inside structured rows. Render `prior_reasoning` and the previous note in their own block labelled as agent-written and unverified, capped at `max_prior_note_chars`.
- Expose only the closed tool set: the store's read tools `get_bars`, `get_observations`, `read_text`, `get_calendar` and `get_account` (signatures as defined by the store), the agent extras `get_instrument`, `thesis_history` and `risk_math`, plus three side-effecting tools: subscribe, cancel and `submit_intent`. Every tool call carries the run's `RunGrant`. Agents get no shell, files, web, messaging or broker access.
- Gate `submit_intent` on the latest `account.risk_state` observation, which the harness reads itself with `get_account` { kinds: [`account.risk_state`] } and the run's `RunGrant` just before each `submit_intent` (a harness call that does not count toward `max_store_queries`), not on the pack's `risk_view`, which may be out of date. In `reduce_only` it allows only reduce, close, `cancel_entry` and `modify_exits`. In halted and flattening it is removed.
- Limit `submit_intent` to exit-side actions on any wake where `late_by_ms` &gt; `max_late_entry_s` x 1000 (`max_late_entry_s` 900). `queued_ms` does not count toward this guard; risk's intent-age and price checks cover current prices. This stops a `catch_up` wake from acting on an entry trigger that is already old.
- Turn each `IntentDraft` into a contract `OrderIntent`. Fill in identity and idempotency fields, stamp `created_at` from the session clock at the moment of submission, normalise prices to the tick grid and quantity to the lot grid, and run the deterministic pre-flight. Then write the intent to the run log and journal, send it synchronously to risk, and return the `RiskDecision` to the model.
- Track every `observation_id` shown to the run, from the pack and from store tool results, so evidence can be checked. `account.order`, `account.fill`, `account.bracket` and `account.position` rows are limited by the store to the run's session and `agent_id`, across all of this agent's theses; `account.risk_state` rows are account-wide for the session.
- Make every subscription point to its reasoning. The model calls subscribe { condition, `fire_policy`, `cooldown_s`?, `coalesce_quiet_s`?, `deadline_at`?, `expires_at`, message (&lt;= 500), why (&lt;= 1000), `new_thesis`?: { `instrument_id` }, `add_to`? }; the harness journals why first, then calls ushko's subscribe with `thesis_id` (the run's thesis or, for `new_thesis`, a newly minted th_ ULID passed together with `new_thesis_instrument_id` = `new_thesis.instrument_id`), `reasoning_ref`, `subscribe_seq` (&gt;= 1 per (`agent_id`, `thesis_id`, `wake_id`), continued after the highest used on a retry attempt, read from the run log) and the `RunGrant`; ushko computes `idempotency_key` = hash(`agent_id`, `thesis_id`, `wake_id`, `subscribe_seq`).
- Keep every live thesis watched. At run end the harness warns the model if a working entry has no condition. Ushko's system subscriptions (`order_event`, `risk_notice`, `corporate_action`, `event_status` and review) cover brackets and open positions; the harness never auto-subscribes, not even at the daily cost cap.
- Enforce per-run budgets (model calls, tokens, tool calls, store queries, wall time), a per-agent cost meter for each UTC day and `max_concurrent_runs` per agent. Per-run budgets `max_store_queries` 10 and limit &lt;= 200 are tighter than the store caps (`max_queries_per_run` 50, `query_max_rows` 500). End runs cleanly when a cap is hit.
- In replay the session clock holds at `pack.as_of` while a run is in flight. `created_at` = session clock at submit (= `pack.as_of`), so risk's `received_at` equals it. Agent latency is charged only by risk's `SimBroker`: an order from an intent fills only against prices whose interval starts at or after `created_at` + `replay_run_latency_s`. The in-process replay runner enforces `max_run_wall_s` on wall time. At the limit it cancels the run's task, so no further tool call is made, and calls `end_run`(status timeout, `end_reason` `wall_timeout`). If the runner itself dies, ushko ends the run as timeout on wall time, which releases the feeder's run barrier.
- Record a full trace of every run in a durable run log owned by the runner, and journal it. The trace holds the requested and served model id, the prompt, template and tool-schema versions, and every model request, model response and tool result, each by hash and blob.

## Inputs

| From | What |
|---|---|
| [Ushko](ushko.md) | Wake trigger on `ushko-agents` (Multica wakeup in paper and live, in-process launcher in replay), then the `ContextPack`, `RunGrant` and attempt as the reply to `start_run`. The pack carries the trigger, `late_by_ms`, recent structured observations (for a world-event wake, the triggering `event.state` revision and the latest revision of each event in the thesis's event refs), store-fenced untrusted excerpts, position, open brackets, prior reasoning and message, and the read-only `risk_view` and source health. |
| [Point-in-time data store](store.md) | Results of the store read tools (`get_bars`, `get_observations`, `read_text`, `get_calendar`, `get_account`) on `agents-store` (pull only). They include Instrument rows and the latest `account.*` observations (position, bracket, order, `risk_state`) that risk writes over `risk-store`. |
| [Risk and execution](risk.md) | `RiskDecision` on `risk-agents`, the synchronous reply to each `OrderIntent`: accepted, resized or rejected, with `reject_codes`, the approved quantity and prices, `bracket_id` and `limits_version`. On a retry attempt, also the `get_decision` reply: { decision: `RiskDecision` } \| { `not_found`: true }. |
| [Ushko](ushko.md) | Subscription record (status, version) on `agents-ushko`, the synchronous reply to each subscribe or cancel. |
| operator config (not a graph edge) | `AgentConfig`: model, prompts, universe, budgets and guard parameters. It is versioned, its behavioural fields are hashed into `agent_version`, and agents cannot read or change the operational fields. |

## Outputs

| To | What |
|---|---|
| [Ushko](ushko.md) | Subscription create and cancel on `agents-ushko`. The harness sets `thesis_id`, `new_thesis_instrument_id` (only when it mints a thesis), `subscribe_seq` and `reasoning_ref`; ushko takes `created_by_run_id` from the `RunGrant` and computes `idempotency_key`. The harness attaches the `RunGrant`. |
| [Ushko](ushko.md) | `end_run`(`agent_run_id`, status: completed\|failed\|timeout, `end_reason`?, `reasoning_summary`? (&lt;= 1000), `next_message`? (&lt;= 500)) on `agents-ushko`, after the run opened with `start_run`(`wake_id`, `agent_run_id`, `agent_version`). Ushko uses the summary and note to fill `prior_reasoning` on later wakes and releases the (`agent_id`, `thesis_id`) lock. |
| [Point-in-time data store](store.md) | Store read tool calls on `agents-store`, carrying the `RunGrant` as the run token. `as_of` is never later than the session clock, which replay holds at `pack.as_of` during a run. |
| [Risk and execution](risk.md) | `OrderIntent` on `agents-risk`, exactly as defined in the contract, with the `RunGrant`. The model never sets `intent_id`, `intent_seq`, `idempotency_key`, Scoped, `agent_id`, `agent_version`, `thesis_id`, `agent_run_id`, `wake_id` or `created_at`. On a retry attempt the harness also calls `get_decision`(`run_grant`, `intent_seq`) for each intent sent without a recorded `RiskDecision`. |
| [Journal and replay](journal.md) | `JournalEntry` records on `agents-journal` with `correlation_id` = `thesis_id`: the `AgentRun` with its trace, each query and its result hash, each reasoning entry, each pre-flight error and each normalisation. Each `OrderIntent` is journaled before it is sent, and each `RiskDecision` when it is received. |

## Carried over from Ushko

- The wakeup contract. Ushko already wakes Multica agents with a message on a ticket, and the runner keeps that shape so delivery, retry and dead-letter handling carry over.
- The ticket becomes `thesis_id`. Every run, subscription, intent and bracket is scoped to one thesis.
- Subscribe and end the run. Agents never poll or wait; they register a condition and exit.
- The note to the next run (Subscription.message and `next_message`) and the pre-armed deadline wakeup (`deadline_at`) as a safety net.
- Catch-up after downtime, now surfaced to the agent as `late_by_ms` and limited to exit-side actions when the delay is long.
- The activity-log habit. Every run's actions are recorded, now as hash-chained journal entries.

## Design decisions

1. Run agents in a dedicated headless runner that calls a model API with a self-written tool loop. Keep the Multica-style wakeup shape as its front door.

   *Why:* Multica runs coding-agent CLIs (for example Claude Code and Codex) that come with shell and file tools, so a closed tool set, byte-level traces and simulated-clock replay are hard to guarantee there. Keeping the wakeup shape lets ushko's delivery, retry and dead-letter code carry over. The headless runner is the only process that calls the model and holds the `RunGrant`. No Multica coding-agent session is given a run token or `RunGrant`. The runner hard-stops a run at `max_run_wall_s`, which must be below ushko's `max_run_s`.

2. Use one `agent_id` per strategy, with a declared universe. Each run is bound to its wake's `thesis_id` and that thesis's single instrument. There is no LLM portfolio manager.

   *Why:* Per-instrument agents multiply the `agent_versions` to promote, and a coordinating LLM adds cost and a second injection surface. Limits across theses are risk's job.

3. A new thesis can start in only two ways: an operator bootstrap entry in ushko's config (ushko mints the thesis and sends one wake through a system subscription), or subscribe with `new_thesis` on an instrument in the universe during a run. A run may create at most `max_new_theses_per_run` new theses (default 1).

   *Why:* This caps how far one run, including a steered one, can widen its footprint. New subscriptions also count against `max_subscriptions_per_agent`.

4. The harness, not the model, fills identity, idempotency and timestamp fields. It then normalises prices and quantities and runs a deterministic pre-flight. Risk re-checks everything that passes.

   *Why:* The model cannot spoof `thesis_id` or reuse keys. Local feedback is cheap and saves the order-rate and intents-per-hour budgets for real attempts. Normalisation is conservative and journaled, so no change is hidden.

5. A resized approval is final. A rejection with a revisable code (`SCHEMA_INVALID`, `PRICE_BAND`, `TICK_INVALID`, `MARKET_ENTRY_NOT_ALLOWED`, `STOP_REQUIRED`, `STOP_WRONG_SIDE`, `STOP_TOO_WIDE`, `STOP_WIDEN`, `SIZE_BELOW_MIN`, `INTENT_TOO_OLD`, `ENTRY_LIFETIME_TOO_LONG` or `EVIDENCE_MISSING`) allows at most `max_intent_revisions_per_run` (default 1) new intent. Every other `RejectCode`, including `EVENT_UNCONFIRMED` and `EVENT_EXPOSURE`, is terminal for the run and ends trading for that run.

   *Why:* Retry loops would probe limits and burn the rate budget. A run that hits a terminal code may only subscribe for a later condition.

6. Defend against prompt injection by structure rather than detection. The structure is a closed tool set, fenced and truncated untrusted text (including long strings in structured rows), notes labelled as agent-written, a thesis-bound instrument, and risk as the final defence.

   *Why:* Detecting injected text is unreliable. Risk bounds a fully steered run to within-limit intents on its thesis instrument; `max_intents_per_run` is a harness guard, not an enforced bound. `require_structured_evidence` is a weak signal, not a defence.

7. Replay determinism comes from recording, not from sampling settings. The exact model id is pinned in `agent_version`, and every request, response and tool result is stored. In recorded mode (`ReplaySessionConfig.agent_mode` recorded) tools re-execute against recorded model outputs and the run stops at the first divergence. In `live_llm` mode the model is called again, and each repeat is a separate replay session.

   *Why:* Sampling controls differ by model and provider and do not guarantee identical outputs, and providers may change what an id serves. A run served by any model other than the pinned one does not submit intents.

8. Record each model's training cutoff (`model.knowledge_cutoff`) in `AgentConfig`. Replay reports split results at that date, and promotion gates count only windows after it.

   *Why:* Replay cannot remove what the model already knows about later events, so windows before its cutoff are contaminated. Paper remains required before live.

9. `agent_version` hashes every field that changes behaviour: model, critic, prompts, template, tool schema, harness version, universe, run budgets and intent and loop guards. It excludes operational fields (cost caps, alerts, concurrency, latency target).

   *Why:* Any behavioural change sends promotion back to replay, as the contract requires. Changing a cost alert should not.

10. A proposer/critic split is optional per agent. When it is enabled, a second model pass reviews each `IntentDraft` inside the same run before `submit_intent`, and the critic's model and prompt are part of `agent_version`.

   *Why:* A critic can catch some reasoning and unit errors, but it adds cost and latency to every intent and reads the same untrusted text. Enable it only if replay shows it removes a measurable class of errors.

## Interfaces

### Agent tool set

*tool*

```ts
// Harness fills agent_id, thesis_id, Scoped, run and wake ids, created_at, intent idempotency
//   keys, subscribe_seq and run_grant. Store text arrives fenced by the store and passes through unchanged.
// Read-only store tools (signatures as defined by the store; as_of <= session clock):
get_bars, get_observations, read_text, get_calendar, get_account
  // per run: max_store_queries 10, limit <= 200 (store caps: max_queries_per_run 50, query_max_rows 500);
  //   account.risk_state: account-wide for the session; order, fill, bracket and position rows:
  //   the run's session and agent_id, across all of this agent's theses
// Read-only agent extras:
get_instrument({ instrument_id } | { symbol, venue? }) -> Instrument[]   // valid at as_of
thesis_history({ limit<=10 }) -> { runs[], intents[], decisions[] }  // runner's own run log
risk_math({ instrument_id, side, quantity | notional, entry, stop, target? })
  -> { quantity, notional, risk_amount, risk_pct_equity, reward_to_risk }
  // advisory pure code: uses multiplier and lot_size, plus equity from the latest
  // account.risk_state, read by the harness through get_account
// Side-effecting: exactly three
subscribe({ condition, fire_policy, cooldown_s?, coalesce_quiet_s?, deadline_at?, expires_at,
            message (<= 500), why (<= 1000), new_thesis?: { instrument_id }, add_to? })
  -> Subscription
    // why journaled first; then ushko subscribe({ model fields, thesis_id,
    // new_thesis_instrument_id?,
  //   reasoning_ref, subscribe_seq, run_grant }). Without new_thesis: thesis_id is the run's thesis and
  //   new_thesis_instrument_id is omitted. With new_thesis: the harness mints a new th_ ULID as
  //   thesis_id and sets
  //   new_thesis_instrument_id = new_thesis.instrument_id, which must be in
  //   AgentConfig.universe and counts against max_new_theses_per_run.
cancel({ subscription_id }) -> Subscription  // own thesis only; ushko refuses system subs
submit_intent(IntentDraft) -> { decision: RiskDecision, normalized: IntentDraft } | PreflightError
// Availability of submit_intent: normal: all actions
//   reduce_only, or late_by_ms > max_late_entry_s x 1000: reduce | close | cancel_entry | modify_exits
//   halted, flattening, served-model mismatch, daily cost cap reached: tool removed
```

### IntentDraft and pre-flight

*tool*

```text
IntentDraft {             // written by the model; strict schema, Dec as strings, no floats
  action, instrument_id, side, size, entry, stop?, target?, expires_at, bracket_id?,
  rationale (<= 2000 chars), evidence: observation_id[] (>= 1)
  // no time in force: risk chooses entry TIF (GTD at expires_at, or day) and exits are always GTC
}
// Harness adds: intent_id, intent_seq (>= 1 per wake_id; continues after the highest used on a
//   retry attempt), idempotency_key = hash(agent_id, thesis_id, wake_id, intent_seq), Scoped,
//   agent_id, agent_version, thesis_id, agent_run_id, wake_id, schema_version,
//   created_at (session clock at submit).
// Normalisation (journaled and returned to the model): limit entry and target rounded to tick
//   in the passive direction; stop rounded to tick toward entry; quantity rounded down to lot.
Pre-flight codes (all failures are reported together):
  schema_invalid | action_not_allowed_in_state | instrument_not_in_thesis |
  bracket_not_in_thesis | action_state_conflict | side_conflicts_position |
  missing_stop_or_target | stop_wrong_side | target_wrong_side | quantity_below_lot |
  evidence_not_seen | evidence_untrusted_only | data_stale (from source_health) |
  price_out_of_band (preflight_band_pct vs last seen price) |
  conflicting_intent | max_intents_per_run
PreflightError { codes[], details, revisions_left }
// A PreflightError counts as a revision. Pre-flight is advisory: risk runs its own checks;
//   instrument_not_in_thesis is mirrored at risk as THESIS_INSTRUMENT_MISMATCH, the other
//   pre-flight codes are harness-only.
```

### AgentConfig

*config*

```yaml
AgentConfig {                                      // operator-only, versioned
  agent_id, strategy_prompt_ref, system_prompt_version, tool_schema_version,
  render_template_version, harness_version
  model: { provider, model_id, effort?, max_output_tokens, knowledge_cutoff }  // exact id
  critic?: { model_id, prompt_ref }
  universe: instrument_id[]  // checked against allowed_instruments in paper and live, and in replay against
                             //   the store's as-of universe for ReplaySessionConfig.universe_rule
  run_budget: { max_model_calls: 12, max_tool_calls: 25, max_store_queries: 10, max_input_tokens:
                200000, max_output_tokens: 16000, max_run_wall_s: 300 }  // < ushko max_run_s
  intents: { max_intents_per_run: 3, max_intent_revisions_per_run: 1, max_late_entry_s: 900,
             require_structured_evidence: true, preflight_band_pct: 2, max_in_doubt_resends: 2,
             revisable_reject_codes: [SCHEMA_INVALID, PRICE_BAND, TICK_INVALID, MARKET_ENTRY_NOT_ALLOWED,
               STOP_REQUIRED, STOP_WRONG_SIDE, STOP_TOO_WIDE, STOP_WIDEN, SIZE_BELOW_MIN,
               INTENT_TOO_OLD, ENTRY_LIFETIME_TOO_LONG, EVIDENCE_MISSING] }  // others terminal
  untrusted: { structured_string_max_chars: 64, max_prior_note_chars: 1500 }
  loops: { min_cooldown_s: 300, max_noop_runs_per_thesis_day: 8 /* alert only */, max_new_theses_per_run: 1 }
  replay: { replay_sessions_per_eval: 3 }  // run latency: ReplaySessionConfig.replay_run_latency_s
  allow_model_fallback: false          // true only in replay experiments
  ops: { max_cost_per_run: Dec, max_cost_per_agent_day: Dec, cost_alert_pct: 80,
         max_concurrent_runs: 4, latency_target_p95_s: 120 }   // not hashed
}
agent_version = hash(all fields except ops)
// Cost = provider-reported usage x an operator-maintained price table; no prices in code.
// Days for budgets and loop counters are UTC days in every asset class.
```

### AgentRun extension (trace)

*record*

```text
AgentRun (contract fields unchanged) + {          // extension owned by agents
  attempt                                         // from the start_run reply (Wake.delivery.attempts)
  end_reason: normal | budget_exhausted | preflight_loop | refusal | model_mismatch |
              model_error | wall_timeout | dependency_unavailable | crash | daily_cost_cap
  next_message (<= 500 chars)                     // note for the next run on this thesis
  in_doubt_intent_ids: string[]                   // sent, but no RiskDecision received
  trace: {
    model_requested, model_served, render_template_version, strategy_prompt_hash,
    tool_schema_version, params: { effort?, max_output_tokens }, pack_hash,
    steps: [{ seq, kind: model | tool | preflight, name?, request_hash, response_hash,
              blob_ref, input_tokens?, output_tokens?, cached_input_tokens?,
              cost?: Dec, latency_ms, error? }],
    seen_observation_ids: string[],
    budget_used: { model_calls, tool_calls, queries, input_tokens, output_tokens,
                   cost: Dec, wall_ms }
  }
  replay?: { kind: recorded | live_llm, source_run_id? (recorded only), diverged_at_step? }
    // kind = the journal's ReplaySessionConfig.agent_mode, which defines both modes
}
// status: wall_timeout -> timeout; model_error, model_mismatch, dependency_unavailable,
//   crash -> failed; daily_cost_cap and all others -> completed. ushko retries only failed
//   and timeout.
// recorded: model outputs from source_run_id; tools re-execute; the first hash mismatch
//   sets diverged_at_step and ends the run
```

### Run lifecycle on ushko-agents and agents-ushko

*api*

```ts
// Trigger: a Multica wakeup (paper, live) or the in-process launcher (replay) triggers the
//   runner with the short wake text. No Multica coding-agent session holds a RunGrant.
// runner -> ushko (only the registered headless runner, mTLS identity per runner host)
start_run(wake_id, agent_run_id, agent_version)
  -> { context_pack, run_grant, attempt } | { duplicate: true, end_now: true }
end_run(agent_run_id, status: completed | failed | timeout, end_reason?,
        reasoning_summary? (<= 1000), next_message? (<= 500))
  // ushko fills prior_reasoning from these and releases the (agent_id, thesis_id) lock;
  //   failed and timeout -> ushko re-opens the wake for the next attempt (up to wake_max_attempts,
  //   then dead_letter and an operator alert); the next start_run returns attempt + 1
// Every tool call (store, ushko, risk) carries run_grant.
// runner -> ushko on agents-ushko (contract: Subscription create and cancel)
subscribe({ model fields, thesis_id, new_thesis_instrument_id?, reasoning_ref, subscribe_seq, run_grant })
  -> Subscription | idempotency_conflict
cancel({ subscription_id, run_grant }) -> Subscription | system_subscription
  // same subscribe_seq and payload hash -> the existing Subscription; else idempotency_conflict, no change
// Wake retry (attempt > 1), before any model call:
//   1. load this wake_id's earlier intents from the runner's durable run log
//   2. for every intent_seq sent without a recorded RiskDecision, call risk's get_decision(run_grant,
//      intent_seq) with this run's RunGrant; not_found means the intent was never decided and its
//      key is now retired, so it will never be placed
//   3. render all earlier intents and decisions into context, and continue intent_seq and
//      subscribe_seq after the highest used
// submit_intent for open and add stays unavailable until every in-doubt intent is resolved.
// An old intent is never resent under a new RunGrant.
```

## Failure modes

| What breaks | How we notice | What happens |
|---|---|---|
| Hallucinated instrument, number, bracket or evidence id. | Pre-flight catches it: an instrument outside the thesis, a `bracket_id` from another thesis, an evidence id not in `seen_observation_ids`, a price outside `preflight_band_pct` of the last seen price, a stop or target on the wrong side, or an unparseable Dec. | Return a `PreflightError`, which counts as a revision. After `max_intent_revisions_per_run`, end the run with `preflight_loop` and journal it. Risk would reject the intent anyway. |
| Contradictory intents, within one run or across agents. | Within a run, pre-flight flags `conflicting_intent` (opposite sides, or a close right after an open) and `action_state_conflict` (an open while a bracket is working). Across agents, risk rejects with `THESIS_CONFLICT`. | The first accepted intent stands and the later one gets a reject code. No agent can cancel or modify the brackets of another thesis. |
| Re-subscription loop or wake storm. | Two signals: a subscribe whose condition hash matches an active subscription on the thesis, and no-op runs above `max_noop_runs_per_thesis_day`. | A duplicate subscribe returns the existing subscription, and `min_cooldown_s` applies to `fire_policy` every. At the threshold, the harness alerts the operator; storm control belongs to ushko. Review wakes and broker-side exits continue. |
| Runaway cost. | The harness checks per-run counters before every model call. It keeps a per-agent meter for each UTC day from provider-reported usage and alerts at `cost_alert_pct`. | At a per-run cap, allow one final turn with no tools to write the outcome, then end with `budget_exhausted`. At the daily cap, answer each new wake with a model-free run: call `start_run`, make no model call and no subscribe, and call `end_run`(status completed, `end_reason` `daily_cost_cap`, `next_message` listing the skipped `wake_id`). Ushko's review wakes, deadline wakes and system subscriptions, the broker-held exits and `max_holding_period_d` keep covering open positions. Once-subscriptions that fired during the cap are not re-armed. The operator is alerted at `cost_alert_pct` and when the cap is reached. |
| Model outage, refusal or silent model swap. | Provider errors or timeouts, a refusal stop reason, or a `model_served` that differs from the pinned `model_id`. | On errors, retry with backoff within `max_run_wall_s`, then report failed so ushko retries the wake (up to `wake_max_attempts`, then `dead_letter` and alert). On a mismatch, end the run before any side effect and report failed. On a refusal, report completed and alert. Paper and live never fall back to another model automatically. |
| Prompt injection steers the model. | Structural signals: evidence that is all `untrusted_text`, an action on an instrument outside the thesis, a burst of subscribe or `new_thesis` calls, and runs whose only trigger was untrusted text (flagged for sampled review). | Pre-flight and loop guards block what they can. Risk bounds the rest to limits with a mandatory stop. The source document is added to the red-team replay corpus. |
| Injection persists through the agent's own notes. | A steered run writes instructions into `next_message`, a subscription message or `reasoning_summary`, and the next pack would show them as trusted prior reasoning. | Notes are capped at `max_prior_note_chars` and rendered in a separate block labelled as agent-written and unverified, never as system text. Pre-flight applies the same way to every run, so a note cannot widen what the next run may do. |
| The risk call times out after an intent is sent (in-doubt intent). | `submit_intent` gets no `RiskDecision` within the call timeout, and the run log shows the intent as journaled and sent. | Resend the unchanged intent (same `RunGrant` and `idempotency_key`) up to `intents.max_in_doubt_resends` (2) times; risk returns the original decision or decides the intent now. If it is still unknown, withhold open and add for the rest of the run, list the intent in `in_doubt_intent_ids`, and end the run with `end_reason` `dependency_unavailable` (status failed). The retry attempt resolves it with `get_decision` before any model call. |
| Journal or run log unavailable. | A write-ahead write to the journal or the runner's run log fails or times out. | Withhold `submit_intent` and subscribe, end the run with `dependency_unavailable`, and report failed so ushko retries. Risk independently rejects new intents when its own journal is down, and resting exits are unaffected. |
| Run crashes or times out after `submit_intent`. | `start_run` succeeded but no `end_run` arrived, and the run log holds intents that were sent but no final outcome. | The retry attempt resolves every in-doubt intent with `get_decision` before any model call, then renders earlier intents and decisions into context and continues `intent_seq` after the highest used. Until all are resolved, open and add are withheld, so a lost decision can never be doubled by a resubmit. |
| Price levels in prior reasoning are stale after a corporate action. | An observation such as a split or a special dividend on the thesis instrument has a `known_at` later than the previous run's `pack.as_of`. | The harness puts a banner at the top of the pack naming the action. Pre-flight's price band, run against the current price, rejects levels copied from the old scale. Adjusting the levels of existing subscriptions is ushko's job. |

## Build order

1. Build the runner skeleton: the Multica-compatible wakeup trigger, `start_run` and `end_run` with the `RunGrant`, the durable run log, `ContextPack` rendering with store-fenced untrusted text passed through unchanged and labelled notes, the store read tools with scoping, and trace recording. Run it in replay only, with the held session clock and no `submit_intent`.
2. Add `submit_intent`: the `IntentDraft` schema, normalisation, pre-flight, write-ahead journaling and in-doubt handling. Test it against risk and the simulated broker in replay. Table-driven boundary tests for `preflight_band_pct` (|`limit_price` - last seen price| / last seen price x 100 &gt; `preflight_band_pct` gives `price_out_of_band`) and `cost_alert_pct` (day cost x 100 / `max_cost_per_agent_day` &gt;= `cost_alert_pct` raises the alert), at, below and above the boundary.
3. Add subscribe and cancel with the why-to-reasoning_ref flow, thesis minting limits, duplicate suppression and loop alerts. Then add budgets and the cost meter.
4. Add the recorded and `live_llm` replay modes (journal's `ReplaySessionConfig.agent_mode`), with divergence reporting, separate sessions per repeat and the pre-cutoff/post-cutoff split. Turn the injection red-team corpus into a replay suite that gates promotion.
5. Add outage, refusal and served-model handling, journal-down handling and operator alerts. Then promote to paper.
6. Optionally add the critic pass, enabling it only if replay against the same corpus shows a measured gain.

## Candidates to evaluate

- **Multica (existing farm)**: An open-source platform that runs coding-agent CLIs such as Claude Code and Codex against issues. Reuse the wakeup shape and dashboard. Check whether a run can be limited to our tools only, and whether every model request and response can be captured.
- **Model API with a self-written tool loop (for example the Anthropic Messages API)**: Gives the most control over the tool surface and recording. Verify at evaluation time: current model ids, strict tool-schema support, which sampling controls each model accepts, and data retention terms.
- **Hosted agent platform (for example Claude Managed Agents)**: Its docs show the built-in toolset can be disabled per tool or as a whole, and custom tools are executed by our application. Check event capture fidelity, retention, per-session cost caps, and whether runs can be driven from a simulated clock for replay.
- **Agent frameworks (for example OpenAI Agents SDK, LangGraph, Pydantic AI)**: These support multiple providers. Check trace capture, how much hidden prompt text they add, and whether replay can inject recorded model outputs and tool results.
- **MCP as the tool transport**: One tool server for the store, ushko and risk tools would work with any runtime. Weigh the extra network hop and auth surface against that reuse. The harness must still own identity fields and pre-flight.

## Open questions

- Should the runner be built now, or should it be prototyped on Multica in paper mode and migrated later? That depends on whether Multica can enforce a closed tool set and record full traces.
- Should replay hide instrument identities to reduce model memory leakage, given that this makes replay behaviour differ from live?
- Should agents get a read-only journal query (a new edge) for history across theses, or are the runner's run log and the account observations enough? The contract adds an edge only by an explicit change, as it did for `risk-store` and for the `events-store` ingest edge.
- How should futures rolls be handled when a thesis is bound to one instrument? One option is to close and open a new thesis on the next contract, linked by a field such as `parent_thesis_id`.
- The late-entry guard (`max_late_entry_s`) measures ushko's delay (`late_by_ms`), not the age of the world event behind a wake. Should the harness also limit entries by the time since the event's `first_reported_at`? See the World events open questions.
- `max_new_theses_per_run` (1) and `max_subscriptions_per_agent` (50) limit how many 'if X, then Y' event theses one agent can hold. Event theses on oil or gold usually need `etf` or `future` in `allowed_asset_classes`, and in replay perhaps a `static_list` `universe_rule`, which fails the replay gate. See the World events open questions.
