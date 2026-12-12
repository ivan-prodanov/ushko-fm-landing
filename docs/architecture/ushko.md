# Ushko: the trigger engine

**Ushko · deterministic code** · This is Ushko: plain code watches conditions and wakes agents.

This box is Ushko: the service pattern the farm already runs, rebuilt to watch an ordered data stream instead of polling Jenkins, Gerrit and Jira. Agents hand it a condition in a closed JSON language and end their run. Plain code evaluates each new observation from the store at its `known_at`, coalesces bursts per (`agent_id`, `thesis_id`), and wakes that agent with a frozen, hashed context pack. It is the only thing that starts an agent run. It holds no broker credentials and never evaluates free text.

[← System design overview](../architecture.md)

## What carries over from Ushko, and what changes

- Carried, behaviour: subscribe, then end the run (R1, Q7). The agent hands over a condition and a note, is told to end its run, and uses no tokens or runtime slot while it waits.
- Carried, behaviour: a wake goes to one agent on one unit of work. Ushko's (agent, ticket) becomes (`agent_id`, `thesis_id`). Changed: Ushko's R2 lets a subscription wake a different agent; ushko.fm wakes only the agent that subscribed.
- Carried, behaviour: the burst rule, due at min(last signal + quiet, first signal + cap), and final events at once (R3, R4, R17). Gerrit's 3-minute quiet and 15-minute cap become `coalesce_quiet_s` 30 and `coalesce_max_s` 300, and 'final events at once' becomes the `coalesce_max_urgent_s` window.
- Carried, behaviour: the agent's note comes back on the wake (R5). Here it is Subscription.message plus `prior_reasoning`, delivered inside the `ContextPack` rather than in the wake text.
- Carried, behaviour: the pre-armed safety-net wakeup (R7), armed before the wait starts so it fires even if Ushko is down. Here there is one per thesis with a position or a deadline, set a margin after the due time, in paper and live only.
- Carried, engine rules: signals claimed before any CLI call, in one transaction; the dispatch queue rebuilt from stored states at startup; per-key serialisation with bounded parallelism (Ushko serialises per ticket and runs 4 in parallel); and one wakeup per result with trigger-only retries.
- Carried, engine rules: every signal is stored with a disposition, silent:&lt;reason&gt; included, so why nobody woke is a stored fact (Q8, R33). Here these are trigger dispositions, with held:&lt;reason&gt; added.
- Carried, engine rules: a catch-up cursor that moves only in the transaction that processed its rows (the Jira source's `source_state` pattern). Changed: Gerrit's 30-day expiry is after inactivity, while `subscription_max_ttl_d` 30 is an absolute limit from creation.
- Carried, code or template: the .NET 10 service shape (one process as a Windows service, Kestrel and minimal APIs, hand-written SQL on PostgreSQL through Npgsql, numbered migrations, no Entity Framework). Also the Multica CLI adapter with its recorded contract transcripts: update re-arms and trigger re-fires a fired wakeup, and a missing id fails with 'invalid wakeup id' (exit 5).
- Carried, operations and UI: the dashboard idiom (stuck items first, what each waiting item needs and what will resume it, the exact content of every wake, clock times instead of countdowns). Also the landing page's visual language with coral as Ushko's wake colour, Entra sign-in with a read allowlist, the healthy-zombie banner, and /health with its timing and deep views.
- Changes: streams instead of polling. Ushko's per-source pollers and ISource diffing move into the store's ingest, and ushko reads one ordered observation stream, so live evaluation and catch-up are one code path.
- Changes: conditions are a typed financial DSL evaluated on every observation, not per-source diff rules. Owner-account suppression (R10) shrinks to silent:`own_action` for the agent's own closes and cancels; fills, rejections and stop hits always wake the agent.
- Changes: time. Ushko runs on wall time, but every ushko.fm timer runs on the session clock, so replay is reproducible and can run faster than real time.
- Changes: latency. Ushko's requirements target a build-end wake within half a minute and a merge wake within about a minute, with 15 s Jenkins and 60 s Gerrit polls. ushko.fm targets `eval_budget_ms` 1000 from `known_at` to trigger, plus `delivery_budget_s` 30 for the runtime; the Multica part is not yet measured.
- Changes: identity and payload. Ushko's single shared agent key becomes one signed `RunGrant` per run, minted at `start_run` and obtainable only by the registered headless runner, and the byte-pinned wake text becomes a short wake text plus a structured, hashed `ContextPack`.
- Does not carry over: the Jenkins, Gerrit and Jira sources, the jk and gr compat wire contract, the golden wake texts, legacy id prefixes, the `bridge.db` importer and ticket metadata writes.

## Responsibilities

- Serve the subscription tools (subscribe with optional `add_to`, cancel, and read-only list and get). They are called by the agents harness, not the model; the harness supplies `thesis_id`, `reasoning_ref`, `subscribe_seq` and the `RunGrant`. Validate each condition against the contract's Condition JSON schema (type-tagged leaves, { op, of } combinators), the instrument registry, `max_condition_depth` 3 (checked after flattening directly nested combinators with the same op), `max_subscriptions_per_agent` 50 and `subscription_max_ttl_d` 30, and require `expires_at` (missing: `expires_at_required`). Refuse `thesis_ids` owned by another agent, and unregistered `thesis_ids` that carry no `new_thesis_instrument_id` (`unknown_thesis`). Check every agent `event.state` leaf against the event-leaf floor and its codes against `event.code` as of subscribe time (`invalid_condition` with detail `event_leaf_floor` or `unknown_code`). Events whose latest revision already satisfies the leaf count as already pulsed and are returned as `already_matched`.
- Read the observation stream in a gap-free commit order from a durable cursor per session. Evaluate every active condition incrementally on the session clock, and record a trigger on each false-to-true transition, honouring `fire_policy`, `cooldown_s` and the re-arm band.
- Evaluate account Observations only for subscriptions with the same `session_id`, so a paper or replay fill can never trigger a live subscription.
- Coalesce triggers per (`agent_id`, `thesis_id`) into one wake per burst. `order_event` and `risk_notice` triggers close the window within `coalesce_max_urgent_s`. Triggers that arrive during a run are queued for the next wake.
- Build a `ContextPack` for each wake: the triggers, recent structured observations, untrusted excerpts from the store's excerpt path passed through unchanged, the position (a `PositionView` from the latest `account.position` snapshot) and open brackets, `prior_reasoning` and its message, a read-only `risk_view` copied from the latest `account.risk_state` snapshot, and source health. For a wake with world-event triggers, recent observations include the triggering `event.state` revision and the latest revision of each event in the thesis's event refs. Freeze it with `pack_hash` and rebuild it if it is older than `pack_max_age_s` when the run starts.
- At `start_run`, mint one `RunGrant` per run: { `agent_run_id`, `wake_id`, `agent_id`, `agent_version` (from `start_run`), `thesis_id`, `thesis_instrument_id` (`Thesis.instrument_id`; absent for scan theses), `event_refs` (the `event_id`s of `event.state` rows that fired an agent subscription on this thesis, plus `Thesis.inherited_event_refs`, each within `event_ref_window_h` of `start_run`), mode, `session_id`, `started_at`, `not_after` = `started_at` + `max_run_s`, `key_id`, sig }. The runner presents it to the store (as the run token), to the subscription tools and to risk with `submit_intent`.
- Start every agent run through a `WakeRuntime` adapter (Multica wakeups in paper and live, an in-process runner in replay). Keep one run in flight per (`agent_id`, `thesis_id`), retry delivery, and mark a wake `dead_letter` with an operator alert after `wake_max_attempts`.
- Own the wakes no agent has to ask for: system subscriptions created when a bracket's first `account.bracket` row arrives (order events, risk notices, corporate actions, event status when the row carries an `event_set`, and review; later `account.bracket` rows reset the event status refs); bootstrap wakes from the operator's bootstrap entries in ushko config; a review wake at least every `max_review_interval_h` while a position is open; deadline wakes; and a pre-armed runtime safety net per positioned thesis or pending deadline (paper and live only).
- While the risk state is halted or flattening, hold triggers from agent subscriptions (condition), `deadline_at`, review and bootstrap as held:`risk_halted`, and release them into one wake with `queued_ms` when the state clears. Triggers from the `order_events`, `risk_notice`, `corporate_action` and `event_status` system subscriptions are never held for risk state; a `catch_up` wake during a halt carries only these. While the journal outbox is older than `journal_hold_s`, hold every wake as held:`journal_down`. `reduce_only` holds nothing.
- Recover from downtime by resuming from the stored cursor and sending one `catch_up` wake per affected thesis. End subscriptions when they fire (once), expire, are cancelled or their thesis closes. Close a thesis when it is flat, has no open brackets and has no active agent subscriptions.
- In replay, register every timer with the store's replay feeder, which owns the session clock. Process each released `StreamBatch` and fired timer synchronously: evaluate the rows, close due windows and claim their wakes, then send `StepAck` { consumer: ushko, Scoped, `clock_at`, `acked_seq`, `fired_timer_ids`[], `runs_pending`, `runs_in_flight` }. Send `BarrierUpdate` { Scoped, `runs_pending`, `runs_in_flight` } to the feeder whenever either count changes. A claimed wake, or a wake re-opened for a retry, counts as pending until `start_run` or `dead_letter`. A started run counts as in flight until `end_run` or a timeout ushko declares on wall time. When a failed or timed-out run's wake is re-opened, the same update that ends the run counts the wake as pending, so the barrier never clears between attempts. When `end_run`, or a timeout ushko declares, frees the (`agent_id`, `thesis_id`) lock and a queued window for that key has `closes_at` &lt;= the session clock, ushko claims that window's wake in the same transaction and counts it in `runs_pending` in the same `BarrierUpdate` that ends the run, as it does for a retry. The barrier therefore never clears between a run and its queued follow-up wake. Ushko charges no latency.
- Alert the operator when the account `SourceHealth` goes stale or down. Risk writes `account.risk_state` after every reconciliation, so this is the watchdog for the risk process.
- Send heartbeat(`producer_id`, `clock_at`) to the journal on `ushko-journal` every `journal_heartbeat_s` (5). The journal alerts the operator when none arrives for `producer_heartbeat_alert_s` (60), which is the watchdog for ushko itself.
- Journal every subscription change, trigger and disposition, wake state change, pack, run start and end, and catch-up. Serve the activity log and dashboard so the reason a run started, or did not, is always a stored fact.

## Inputs

| From | What |
|---|---|
| [Point-in-time data store](store.md) | Observation stream over `store-ushko`: every new Observation (market, filings, world events, fundamentals, macro, and the account events risk writes over `risk-store`). Ushko needs a gap-free sequence in commit order, with `known_at` non-decreasing along it within a session. |
| [Point-in-time data store](store.md) | `SourceHealth` per source over `store-ushko`, including the account source. Ushko uses it to hold leaves on stale sources, and it copies it into every `ContextPack`. |
| [Point-in-time data store](store.md) | As-of reads over `store-ushko`, for context packs, `pct_move` references (split-adjusted `prev_close`) and fenced untrusted excerpts from the store's excerpt path. This is a request on an existing edge, not a new edge. `as_of` is never later than the session clock. |
| [LLM agents](agents.md) | subscribe (create or `add_to`), cancel, and read-only list and get over `agents-ushko`, called by the agents harness rather than the model. `agent_id`, Scoped and `created_by_run_id` come from the `RunGrant`, never from arguments; the harness adds `thesis_id`, `reasoning_ref`, `subscribe_seq` and, when it mints a thesis, `new_thesis_instrument_id`; ushko computes `idempotency_key`. |
| [LLM agents](agents.md) | Run lifecycle calls over `agents-ushko`, made only by the registered headless runner (mTLS client identity per runner host), not by model tools: `start_run`(`wake_id`, `agent_run_id`, `agent_version`) claims the wake for its current attempt and returns its `ContextPack`, `RunGrant` and attempt, and `end_run`(`agent_run_id`, status, `end_reason`?, `reasoning_summary`?, `next_message`?) releases the (`agent_id`, `thesis_id`) lock and updates the thesis's reasoning summary and next message. |
| session clock | Current time and timer callbacks. In replay the store's replay feeder advances it to min(next observation `known_at`, earliest timer registered by ushko or risk) and holds it while a run is pending start or in flight. |
| operator config | Versioned engine parameters and bootstrap entries, plus operator actions such as resuming a suspended subscription or retrying a `dead_letter` wake. Each change is journaled. |

## Outputs

| To | What |
|---|---|
| [LLM agents](agents.md) | Wake over `ushko-agents` through the `WakeRuntime`: a short text with mode, `wake_id`, reason, a one-line structured trigger summary and 'call `start_run` first'. It carries no agent message and no observation text. |
| [LLM agents](agents.md) | `ContextPack` and `RunGrant` over `ushko-agents`, returned by `start_run`; the pack is frozen and hashed. |
| [LLM agents](agents.md) | Synchronous replies to the harness's subscription calls: `subscription_id`, version, normalized condition, `expires_at`, `true_now` and the instruction to end the run. |
| [Journal and replay](journal.md) | `JournalEntry` (producer ushko) over `ushko-journal` for every subscription change, trigger with its disposition, wake state change, `ContextPack` (with `pack_hash`), run start and end, hold and release, and catch-up. Entries are sent through a transactional outbox. Also an `ushko.cursor` entry { Scoped, `last_seq`, `last_known_at`, `advanced_at` } every `ushko_cursor_checkpoint_s` (60) of session clock and at clean shutdown, copied from the committed Cursor row, and heartbeat(`producer_id`, `clock_at`) every `journal_heartbeat_s` (5). |
| session clock | Timer registrations (time and `scheduled_event` leaves, `deadline_at`, review due, window closes, pack age), registered with the store's replay feeder in replay so it stops at each one. In replay, also a `StepAck` after each processed step and a `BarrierUpdate` { Scoped, `runs_pending`, `runs_in_flight` } whenever either count changes, for the feeder's run barrier. |
| operator | Activity log, dashboard, and alerts for `dead_letter` wakes, evaluation lag, sequence gaps, stale sources, an account source stale or down (the risk watchdog), suspended subscriptions, held wakes and clock skew. |

## Design decisions

1. Consume the stream by a gap-free sequence assigned at commit, from a durable cursor per Scoped. A gap waits up to `seq_gap_wait_ms`, then alerts and stops advancing. A row whose `known_at` is behind the cursor's `last_known_at` (late backfill) is recorded as silent:`late_row` and evaluates nothing.

   *Why:* Database sequences such as PostgreSQL's are not commit-ordered, so a cursor on them can skip a row that commits late. Evaluating in `known_at` order makes each trigger depend only on rows known when it fired, and catch-up is just reading on from the cursor.

2. Conditions are edge-triggered with persisted leaf state. A leaf with no data starts false, and a stale source holds its last value. Observation, order and time leaves are one-step pulses. A price leaf re-arms only after the value moves back past its level by `rearm_band_bps`.

   *Why:* A level that stays crossed wakes the agent once, and a feed gap never fakes a cross. The re-arm band stops a price hovering at the level from causing a wake storm. A restart restores exact state instead of re-firing everything.

3. Coalesce per (Scoped, `agent_id`, `thesis_id`). The window closes at min(last + quiet, first + `coalesce_max_s`, `first_urgent` + `coalesce_max_urgent_s`). During catch-up, the window uses processing time, and each trigger keeps its original `known_at`.

   *Why:* This is Ushko's burst rule. The short urgent window gathers the fill, bracket close and position update from one stop hit into one wake. Catch-up collapses an outage into one wake instead of replaying old windows.

4. Ushko creates the thesis's system subscriptions (origin system) when the first `account.bracket` row for a bracket arrives, each with a defined condition (see System subscription conditions): `order_events` = `order_event` { `bracket_id`, all eight events }, `fire_policy` every, one per bracket; `risk_notice` = `observation_kind` on `account.risk_state` where `state_change.to` in [`reduce_only`, halted, flattening], one per thesis, so heartbeat rows never match; `corporate_action` = `observation_kind` on the seven `corp_action` kinds for the thesis instrument; `event_status` = `observation_kind` on `event.state` where `event_id` in the thesis's event set (the `event_set` on `account.bracket` rows) and `status_change.to` in [disputed, retracted], plus a built-in check that fires when a revision of a referenced event stops satisfying the where that fired it; urgent, wake reason `risk_notice`, `cooldown_s` = `event_status_cooldown_s`, one per thesis, created at the first `account.bracket` row that carries an `event_set`, with its refs reset (version + 1) at each later one, and fired at once when created or reset if any ref's latest revision is not `confirmed`; review = no condition, fired by ushko's review timer. Ushko creates them while processing that row, before evaluating it, with `armed_after_seq` = the row's `stream_seq` - 1. The creating row and every later row at the same `known_at` are evaluated against them, so a first row that already carries rejected or cancelled wakes the agent. bootstrap system subscriptions come only from operator bootstrap entries. System subscriptions are exempt from `subscription_max_ttl_d` and from `max_subscriptions_per_agent`; they have no `expires_at` and end (status expired) when the thesis closes. Agents cannot cancel them, and storm control never suspends them. The agents harness never creates subscriptions on its own; bootstrap entries in ushko config replace its `bootstrap_watch`.

   *Why:* An agent that forgot to subscribe still hears about its stop hit, a kill switch or a split, and the review guarantee needs no cooperation from the agent. Only ushko creates order-event coverage, so it cannot expire or be crowded out while a position is open.

5. Operator bootstrap entries start an agent's first theses. Ushko config holds `bootstrap: { bootstrap_id, agent_id, instrument_id?, message (<= 500) }[]` (versioned, operator-only, journaled `config.change`). For each entry, once per (`session_id`, `bootstrap_id`), ushko mints a th_ thesis and registers it to (Scoped, `agent_id`). It is an instrument thesis with `Thesis.instrument_id` = `instrument_id` (validated against the instrument registry), or the agent's scan thesis when `instrument_id` is absent. Ushko then creates one origin-system subscription with `system_kind` bootstrap on it. Its trigger's `prior_reasoning.message` is the entry's message, and `reasoning_ref` is absent. The agent subscribes normally during that run. If it does not, the thesis closes under the usual rule.

   *Why:* An agent with no thesis has nothing to wake it, so its first wake must come from somewhere. Putting that in ushko config keeps ushko the only creator of subscriptions the agent did not ask for, and every bootstrap is a journaled operator action.

6. Narrow self-suppression: a bracket closed with `close_reason` `agent_close`, or an entry cancelled by the agent's own `cancel_entry` intent, is recorded as silent:`own_action`. Fills, partial fills, rejections and stop or target hits always wake the agent.

   *Why:* This is the narrow equivalent of Ushko's R10: an agent is not woken only to be told it did what it just asked for. Anything the market or the broker did still wakes it.

7. Claim before delivering. One transaction flips the window's triggers to claimed:&lt;`wake_id`&gt; and stores the pack, and only then is the runtime called. Each wake gets one handle, and retries only trigger that handle again. `Wake.idempotency_key` = hash(`agent_id`, `thesis_id`, sorted `trigger_ids`).

   *Why:* Carried from Ushko: no trigger is lost or delivered twice across crashes. Because a Multica trigger can re-fire a wakeup, `start_run`'s first claim per (`wake_id`, attempt) absorbs any duplicate delivery; ushko dedupes wakes on `Wake.idempotency_key`.

8. Freeze the `ContextPack` at window close (`as_of` = `window_closed_at`) and hand it over through `start_run`. If the run starts more than `pack_max_age_s` after `as_of`, rebuild the pack as of now with the same triggers, and journal both packs. Subscription.message appears only inside the pack, labelled as the agent's own earlier note.

   *Why:* The agent reasons over exactly what the journal can replay, without acting on a pack made stale by retries. Keeping messages and observation text out of the runtime wake text means text shaped by injected content cannot reach the runtime prompt unfenced.

9. Untrusted text reaches the pack only as up to `max_untrusted_excerpts_per_pack` excerpts of at most `max_untrusted_excerpt_chars`, taken from triggering or recent observations through the store's excerpt path and passed through unchanged: the store builds the fence, and ushko never re-escapes or re-fences. A licence-withheld excerpt appears as the store's 'text withheld (licence)' stub. where predicates may only use whitelisted structured payload paths.

   *Why:* One fence builder means one place to test fence escapes and licence flags. News and filings can be crafted. They may cause a wake, which storm control bounds, but they cannot be matched as text, cannot appear unfenced, and still face the risk engine as the final defence.

10. The agents harness mints `thesis_id` (a th_ ULID) and passes `new_thesis_instrument_id` with it; ushko registers the thesis to (Scoped, `agent_id`) on first use, and `Thesis.instrument_id` is required for kind instrument. Ushko registers a new thesis only when `new_thesis_instrument_id` is present, and validates it against the instrument registry. A subscribe whose `thesis_id` is not registered and carries no `new_thesis_instrument_id` is refused with `unknown_thesis`. Scan theses are created only from bootstrap entries. Any other agent then gets `not_owner`. Conditions with no instrument belong to one scan thesis per agent, which has no `instrument_id`, with one exception: an instrument thesis may hold `event.state` leaves, which never carry an instrument, when each meets the event-leaf floor (`status = confirmed` and an actor, target, location or region constraint). Wakes always go to the subscribing agent; there are no cross-agent wakes.

   *Why:* Creating a thesis needs no extra round trip. Ownership stops one agent from steering another's wakes, and a scanning agent still has a coalescing key. `Thesis.instrument_id` is copied into `RunGrant.thesis_instrument_id`, so risk binds each thesis to one instrument and rejects open and add intents from scan theses. A world event moves an instrument without naming it, so a thesis on that instrument must be able to watch it; the floor keeps an instrument thesis from waking on an unconfirmed or unscoped event.

11. In replay the session clock, owned by the store's replay feeder, holds while any run is in flight. Ushko registers every timer (time and `scheduled_event` leaves, `deadline_at`, review due, window closes) with the feeder. Ushko charges no latency.

   *Why:* Simulated time then does not depend on real LLM latency, so ushko's wakes and pack hashes are reproducible. The reaction delay is charged once, by risk's `SimBroker` through the contract parameter `replay_run_latency_s`, not by ushko.

12. In replay, run timeouts are measured on wall time. The session clock is held while a run is in flight, so session-clock timeouts would never expire. Ushko applies `run_start_timeout_s`, `max_run_s` and `run_kill_grace_s` on the wall clock in replay. If no `end_run` arrives by `max_run_s` + `run_kill_grace_s` of wall time after `start_run`, ushko records the run as timeout, releases the (`agent_id`, `thesis_id`) lock, refuses further subscribe and cancel calls from that run, and tells the store's replay feeder the run has ended. `RunGrant.not_after` stays on the session clock. In paper and live the session clock is the wall clock, so nothing changes.

   *Why:* A hung replay run would otherwise hold the session clock, and with it the whole replay session, forever. Wall-time timeouts free the run barrier while every other replay timer stays on the reproducible session clock.

13. While `account.risk_state` is halted or flattening, condition, deadline, review and bootstrap triggers are recorded as held:`risk_halted`. The `order_events`, `risk_notice`, `corporate_action` and `event_status` system triggers are never held for risk state. While ushko's journal outbox is older than `journal_hold_s`, wakes are held:`journal_down`. Held triggers are released into one wake with `queued_ms` when the condition clears. `reduce_only` holds nothing. Meanwhile positions stay covered by the never-held `order_events`, `risk_notice`, `corporate_action` and `event_status` triggers and by broker-side exits. While `risk_state` is halted or flattening, a fired safety net is recorded as held:`risk_halted` and is moved with the review when the state clears. When the state clears, the next review is due at the clear time + `max_review_interval_h`, and the safety net moves to match.

   *Why:* In both states risk rejects every new intent, so a run could do nothing. Broker-side exits protect positions meanwhile, and `reduce_only` still allows useful closing intents.

14. On a split or reverse-split observation for an instrument, suspend `price_cross` leaves and `pct_move` leaves with `at_subscribe` or {price} references at the ex-date, and send a review wake; never rescale. A subscription that contains any suspended leaf (a `price_cross` leaf, or a `pct_move` leaf with an `at_subscribe` or {price} reference) gets status suspended, journaled as `subscription.suspended`, and is named in the review wake. The agent replaces it by subscribing again; only the operator can resume it. `pct_move` leaves with a `prev_close` reference keep running on the store's split-adjusted `prev_close`. `position_pnl` leaves are not suspended, because they read risk's `account.position` rows, which risk keeps consistent across the split. Conditions otherwise use raw, as-traded prices.

   *Why:* A 2-for-1 split halves the price and would falsely fire 'closes below X'. The agent re-subscribes with levels it has reasoned about. Broker orders also use raw prices.

15. `start_run` and `end_run` refuse callers that are not the registered runner identity (mTLS client certificate per runner host). A Multica wakeup only triggers the headless runner; no Multica coding-agent session is given a `RunGrant`.

   *Why:* The `RunGrant` is the only run credential for the store, ushko and risk, so only a known runner host may obtain one, and coding agents on the farm never hold a credential that can reach risk.

16. Event leaves are indexed by `event_type`, then by actor, target and location codes. Each agent `event.state` leaf pulses at most once per (`subscription_id`, `event_id`), on the first revision that satisfies its where; the pulse is spent whether or not the root fires. At subscribe, events whose latest revision already satisfies the leaf count as pulsed and are returned as `already_matched`. `event.report` rows evaluate nothing.

   *Why:* Ushko's cost then follows event revisions (typically about 15 per event), not the number of theses. Without the dedupe, a `fire_policy` every subscription would wake again on every later revision of the same confirmed event, and a new subscription would fire days late on the next revision of an event that confirmed before it existed. An agent that wants to act on an `already_matched` event cites its row, which gives risk the same checks.

17. Normalization flattens directly nested combinators with the same op before the `max_condition_depth` check, so `add_to` (any(old, new)) lets one instrument thesis watch many events. `LeafState` is remapped to the flattened leaf paths.

   *Why:* Flattening does not change meaning. With `one_thesis_per_instrument`, it is the only way to give one instrument several event triggers; nesting would stop at 3 or 4 leaves.

18. `RunGrant.event_refs` carries the `event_id`s of `event.state` rows that fired an agent subscription on the thesis, plus `Thesis.inherited_event_refs`, each within `event_ref_window_h` (72) of `start_run`. When a run woken by a world event mints a thesis with `new_thesis`, the wake's event triggers are copied to the new thesis as inherited refs with their `fired_at`, so they expire like the others.

   *Why:* Risk bounds damage per event on what ushko signs, not only on what the agent cites (R5). Inheriting refs closes the path where a scan wake on an event mints a new instrument thesis whose first open would carry no event, and the window keeps a ref to an event that never confirmed from blocking that thesis forever.

19. `event_status` follows risk's recorded event set. Each `account.bracket` row carries `event_set`; ushko creates the subscription at the first such row and resets its refs (version + 1) at each later one. At creation or reset it fires at once if any ref's latest revision is not `confirmed`. It also pulses when a revision of a ref stops satisfying the where that fired it, from `Thesis.event_triggers`. Its `cooldown_s` is `event_status_cooldown_s` (600).

   *Why:* Ushko and risk then watch the same events, including those an agent cited or added on a later wake. `armed_after_seq` hides rows from before creation, so the check at creation catches a dispute that came first. A change of who did what matters as much as a change of status. The cooldown bounds wakes when an event flaps between `confirmed` and `disputed`, since storm control never suspends system subscriptions.

## Interfaces

### Subscription tools (agents-ushko)

*tool*

```ts
// Called by the agents harness, not the model. agent_id, Scoped and
// created_by_run_id come from the RunGrant, never from arguments.
// System subscriptions are created by ushko internally, not through subscribe, and have no expires_at.
subscribe({
  run_grant,          // RunGrant from start_run; sig and not_after checked
  thesis_id,          // th_ ULID minted by the harness; registered only with
                      // new_thesis_instrument_id, else unknown_thesis if unregistered
  new_thesis_instrument_id?, // set when the harness mints a thesis -> Thesis.instrument_id
  condition,          // contract Condition schema, depth <= max_condition_depth (3) after
                      // flattening directly nested all/all and any/any; agent event.state
                      // leaves must meet the event-leaf floor (see Condition semantics)
  fire_policy?,       // "once" (default) | "every"
  cooldown_s?,        // "every" only; default 0
  coalesce_quiet_s?,  // default 30; allowed 5..coalesce_max_s
  deadline_at?,       // deadline wake if not fired by then; arms the safety net
  expires_at,
    // required (origin agent); <= created_at + subscription_max_ttl_d (30 d), else
    // ttl_too_long; missing -> expires_at_required
  message,            // <= subscription_message_max_chars (500); shown only in the pack
  reasoning_ref,      // je_ id of this run's reasoning (format-checked)
  subscribe_seq,      // >= 1 per (agent_id, thesis_id, wake_id), set by the harness and
                      // continued after the highest used on a retry attempt. Ushko computes
                      // idempotency_key = hash(agent_id, thesis_id, wake_id, subscribe_seq)
                      // with agent_id and wake_id from the RunGrant. The same payload within
                      // idempotency_ttl_h (72) returns the first result; a different payload
                      // is idempotency_conflict.
  add_to?             // sub_ id: condition := any(old, new), flattened when old is an any;
                      // version + 1; leaf state kept, remapped to the flattened leaf paths
}) -> { subscription_id, version, status, expires_at, normalized_condition,
        true_now,     // already true: fires only after it goes false, then true
        already_matched?, // event.state leaves: event_ids whose latest revision already
                      // satisfies the leaf; counted as pulsed, they never fire it
        instruction } // "Subscribed. End your run." plus the true_now note if set
cancel({ run_grant, subscription_id, reason }) -> { status: "cancelled" }
list({ thesis_id?, status? }) -> Subscription[]   // read-only; includes system subs
get({ subscription_id }) -> Subscription & { leaf_states, last_trigger_at?, wake_ids }
errors: invalid_condition (detail event_leaf_floor | unknown_code for event.state leaves)
  | unknown_instrument | depth_exceeded | over_cap
  (50 per agent, system subs excluded) | ttl_too_long | expires_at_required | not_owner
  | unknown_thesis | thesis_closed | system_subscription (cancel refused)
  | session_mismatch | idempotency_conflict
```

### Condition semantics (extends contract v1)

*record*

```ts
// Plain code: no LLM, no free-text matching, no network calls while evaluating
Shape            contract Condition JSON schema: leaves { type: ... }; combinators
                 { op: "all" | "any", of: [...] }; anything else is invalid_condition
price_cross      field: last | bid | ask | mid | close.<bar kind, e.g. close.bar.1d>
                 (completed bars only; bid | ask only if quotes are ingested); raw
                 as-traded prices; true while strictly beyond level; re-arms after the
                 value is back past level by rearm_band_bps (extension, default 10)
pct_move         field: last | mid | close.<bar kind>; move = (value - ref) / ref x 100;
                 threshold_pct is a positive magnitude; up: move >= +threshold_pct,
                 down: move <= -threshold_pct, either: |move| >= threshold_pct; reject
                 threshold_pct <= 0. ref = prev_close (venue session calendar; crypto:
                 UTC day) adjusted for splits whose ex_date <= the row's session date and
                 whose known_at <= the row's known_at (the store's read-time adjustment)
                 | at_subscribe (frozen into the sub) | { price }; at_subscribe and
                 {price} refs are raw and are suspended at a split
position_pnl     evaluated on each account.position row for (session_id, thesis_id).
                 Metric unrealized_pct compares snapshot.unrealized_pct with value
                 using op, and metric unrealized_amount compares snapshot.unrealized_pnl
                 (base_currency). The leaf is true while the latest row satisfies the
                 comparison. Ushko computes no P&L and reads no market rows for this
                 leaf. Risk computes unrealized_pnl and unrealized_pct only from clean
                 marks; rows written on a fill reuse the last clean
                 mark_price; rows written at split adoption use the last clean
                 mark_price multiplied by from / to. On a split instrument risk stops writing these rows
                 from marks until it has adopted the split.
observation_kind pulse on each matching row; where = [{ path, op, value }],
                 op = = != < <= > >= in contains exists; paths only from the
                 Where-path whitelist below. Each whitelisted path has a declared type.
                 = != < <= > >= and in apply only to scalar paths (in: value is a list,
                 true when the field equals one element). contains applies only to
                 array paths (value is one scalar, true when the array has an element
                 equal to it). exists applies to any path. Any other pairing is
                 invalid_condition.
Where-path       per kind, path (type):
whitelist        filing.8k: form (code), items (array of code), is_amendment (boolean),
                   late_detected (boolean)
                 other filing.*: form (code), is_amendment (boolean)
                 news: is_first_in_cluster (boolean), tag_resolution (enum),
                   channels (array of code), publisher_code (code)
                 calendar.earnings: status (enum), fiscal_period (enum),
                   time_of_day (enum)
                 macro.release: series_id (code), release_kind (enum),
                   country (Iso3166Alpha2, scalar)
                 macro.calendar: status (enum), series_ids (array of code)
                 corp_action.split, corp_action.dividend, corp_action.merger,
                   corp_action.spinoff: status (enum)
                 status.venue: scope (enum), venue_state (enum), halt_reason (enum)
                 account.risk_state: state_change.to (enum)
                 event.state: event_id (code), event_type (enum), actors (array of
                   code), targets (array of code), location_country (Iso3166Alpha3,
                   scalar), regions (array of code), target_kinds (array of enum),
                   severity (number; absent means false), status (enum),
                   status_change.to (enum), confirmations (number),
                   tier1_confirmations (number). Counts are as of the latest revision.
                   event.report, event.code and source.health have no paths and are
                   refused in kinds.
                 Text, text_ref and display-name fields are never whitelisted.
                 Example 'earnings out' = { type: observation_kind, kinds:
                 [filing.8k], instrument_id, where: [{ path: items, op: contains,
                 value: "2.02" }] }
Event leaf       an agent observation_kind leaf on event.state: kinds exactly
                 [event.state], no instrument_id, and where names event_type with = or
                 in. On an instrument thesis it also needs status = confirmed
                 (status_change.to alone does not count) and at least one of actors
                 contains, targets contains, location_country = or regions contains;
                 else invalid_condition, detail event_leaf_floor. Scan theses may watch
                 any status. Codes are checked against event.code rows as of subscribe
                 time (detail unknown_code). The leaf pulses at most once per
                 (subscription_id, event_id), on the first revision that satisfies
                 where; the pulse is spent whether or not the root fires. LeafState
                 keeps the event ids for the subscription's life, starting with those
                 already matched at subscribe, so fire_policy every fires once per
                 distinct event. The system event_status leaf is built by ushko (see
                 System subscription conditions). Index: event leaves are indexed by
                 event_type, then by actor, target and location codes; event.report
                 rows evaluate nothing, so cost follows event revisions, not the
                 number of theses.
order_event      pulse on an account.order or account.bracket row for bracket_id whose
                 AccountEvent.event is in events
time             pulse when the session clock reaches at
scheduled_event  calendar earnings needs instrument_id (calendar.earnings rows for it);
                 calendar macro needs series_id (macro.calendar rows whose series_ids
                 contains it); the validator rejects either one missing
                 (invalid_condition). Pulse at each matching event's latest known
                 revision's event_time + offset_s (offset may be negative). A later
                 revision moves the timer. A row with status delayed has no timer until
                 a revision with a new scheduled_at arrives, and cancelled removes the
                 timer.
{ op, of }       all | any evaluated in one step; a pulse is true only within that step;
                 normalization flattens directly nested combinators with the same op,
                 any(any(a, b), c) = any(a, b, c), before the max_condition_depth check
Fire rule        root false -> true; no data = false; stale source holds last value;
                 a revision is a new row at its own known_at, never retracts a wake
Price quality    price_cross and pct_move evaluate only market rows
                 (quote.snapshot, bar.*) whose payload quality is ok. A suspect row
                 leaves the leaf unchanged (it holds its last value, as for a stale
                 source). When market clears the suspect state, the confirming ok rows
                 are evaluated normally.
Account rows     evaluated only for subscriptions with the same session_id
Example          { "op": "any", "of": [ { "type": "price_cross", "instrument_id":
                 "ins_01J...", "field": "close.bar.1d", "direction": "below", "level":
                 "41.50" }, { "type": "observation_kind", "kinds": ["filing.8k"],
                 "instrument_id": "ins_01J..." } ] }
```

### System subscription conditions

*record*

```ts
// Created only inside ushko (origin system); condition required except for review.
// order_events: one per bracket, at its first account.bracket row; risk_notice,
// corporate_action and review: one per thesis, at the same time if not present.
// event_status: one per thesis, at the first account.bracket row that carries an event_set;
// each later account.bracket row resets its refs to that row's event_set (version + 1).
order_events      { type: order_event, bracket_id, events: [filled, partially_filled,
                  stop_hit, target_hit, closed, cancelled, expired, rejected] }
                  fire_policy every; cooldown_s 0; one per bracket; urgent;
                  wake reason order_event
risk_notice       { type: observation_kind, kinds: [account.risk_state], where:
                  [{ path: state_change.to, op: in, value: [reduce_only, halted,
                  flattening] }] }
                  fire_policy every; cooldown_s 0; one per thesis; urgent; wake reason
                  risk_notice; heartbeat rows carry no state_change and never match
corporate_action  { type: observation_kind, kinds: [corp_action.split,
                  corp_action.dividend, corp_action.symbol_change, corp_action.merger,
                  corp_action.spinoff, corp_action.delisting, corp_action.other],
                  instrument_id: Thesis.instrument_id }
                  fire_policy every; instrument theses only; urgent; wake reason
                  risk_notice
event_status      { type: observation_kind, kinds: [event.state], where:
                  [{ path: event_id, op: in, value: <refs = the row's event_set> },
                  { path: status_change.to, op: in, value: [disputed, retracted] }] }
                  plus a built-in check: a revision of a ref that no longer satisfies
                  the where that fired it (Thesis.event_triggers) also pulses.
                  On creation or reset it fires at once if any ref's latest revision
                  is not confirmed. fire_policy every; cooldown_s
                  event_status_cooldown_s; urgent; wake reason risk_notice; never
                  held for risk state; exempt from the caps; no automatic close
review            no condition; fired by the review timer every max_review_interval_h
                  while the thesis has a position or open bracket; wake reason review
bootstrap         { type: time, at: <session clock when the entry is applied> }
                  fire_policy once; wake reason condition; one per (session_id,
                  bootstrap_id), from ushko config bootstrap entries
Where-path whitelist: account.risk_state adds state_change.to
```

### WakeRuntime adapter and run lifecycle (ushko-agents, agents-ushko)

*api*

```ts
interface WakeRuntime {               // Multica in paper and live; in-process in replay
  deliver(target, text) -> handle      // one handle per wake; fuse delivery_fuse_s (60),
                                       // then trigger; retries trigger the same handle
  trigger(handle)
  arm(target, fire_at, text) -> handle // safety net; paper and live only
  move(handle, fire_at, text)          // re-arm; also works after the wakeup fired
  cancel(handle)
  stop_run?(agent_run_id)              // only if the runtime supports it
}
target = { agent_id, thesis_id }       // a Multica wakeup only triggers the headless runner
text   = mode, wake_id, reason, one-line structured trigger summary, "call
         start_run(wake_id) first"; never the agent message or observation text
Safety net: one per thesis that has a position or a pending deadline_at; pre-minted
  wake_id; fire_at = min(review_due_at, earliest deadline_at) + safety_margin_s (600);
  moved after every delivered wake. Its text adds: if start_run fails, there is no
  RunGrant, so do nothing else and end the run; broker-side exits are live.
start_run(wake_id, agent_run_id, agent_version)
  -> { context_pack, run_grant, attempt } | { duplicate: true, end_now: true }
  // registered runner only (mTLS client cert per runner host). The claim is per
  // (wake_id, attempt): it wins when delivery.status is pending or delivered and no
  // run holds the (agent_id, thesis_id) lock, and it then sets status started and
  // records agent_run_id. Any other call gets duplicate. A fired safety net becomes
  // a review wake, except while risk_state is halted or flattening: it is recorded
  // as held:risk_halted, start_run answers duplicate so the run ends at once, and
  // the safety net moves with the review when the state clears. A pack older than
  // pack_max_age_s (300) is rebuilt as of now.
end_run(agent_run_id, status: completed | failed | timeout, end_reason?,
  reasoning_summary? (<= 1000), next_message? (<= 500))
  // registered runner only; releases the (agent_id, thesis_id) lock. completed ->
  // delivery.status completed. failed or timeout -> wake.delivery journaled as
  // failed; if attempts < wake_max_attempts (5), the wake is re-opened (status
  // pending, attempts + 1) and the same handle is triggered again with backoff;
  // otherwise dead_letter and an operator alert.
Multica mapping: deliver, arm = issue wakeup create; move = wakeup update;
  trigger = wakeup trigger; cancel = wakeup delete. Recorded CLI behaviour: update
  re-arms and trigger re-fires a fired wakeup; a missing id fails with
  "invalid wakeup id" (exit 5).
```

### Engine records (ushko extensions to contract v1)

*record*

```text
Subscription += { origin: agent | system, system_kind?: order_events | risk_notice
  | corporate_action | event_status | review | bootstrap, bootstrap_id?, subscribe_seq? (origin agent),
  rearm_band_bps?, armed_after_seq: int64 }  // system: no expires_at
  // armed_after_seq: only stream rows with stream_seq > armed_after_seq count; agent
  //   and bootstrap subscriptions: the committed Cursor.last_seq at creation; system
  //   subscriptions created from an account row: that row's stream_seq - 1
Trigger { trigger_id (trg_), Scoped, subscription_id, agent_id, thesis_id,
  observation_id?, observation_known_at?, fired_at (session clock), urgent,
  disposition: collected | claimed:<wake_id> | queued:run_in_flight
    | held:risk_halted | held:journal_down | silent:cooldown | silent:suspended
    | silent:late_row | silent:own_action | silent:thesis_closed }
Window { key: (Scoped, agent_id, thesis_id), state: open | claimed | delivered,
  first_trigger_at, last_trigger_at, closes_at = min(last + quiet,
  first + coalesce_max_s, first_urgent + coalesce_max_urgent_s),
  not_before? (end of the in-flight run), trigger_ids[] }
  // quiet = smallest coalesce_quiet_s among the window's subscriptions
  // reason = catch_up only if late_by_ms > catch_up_threshold_s x 1000, else the
  //   highest of risk_notice > order_event > condition > deadline > review
Wake.idempotency_key = hash(agent_id, thesis_id, sorted trigger_ids)
Wake.late_by_ms = max over the wake's triggers of (fired_at - observation_known_at),
  where fired_at is the session-clock time ushko evaluated the row; time triggers
  use their due time
Wake.queued_ms = delivery time - window close, for windows held by a run in flight
  or a held:* disposition
RunGrant { agent_run_id, wake_id, agent_id, agent_version, thesis_id,
  thesis_instrument_id? (Thesis.instrument_id; absent for scan theses), event_refs?,
  mode, session_id, started_at, not_after = started_at + max_run_s, key_id, sig }
  // event_refs = event_ids in Thesis.event_triggers and Thesis.inherited_event_refs with
  //   fired_at within event_ref_window_h of start_run; absent when empty
ContextPack.prior_reasoning = { reasoning_ref of the firing subscription, else
  Thesis.last_reasoning_ref; summary = Thesis.last_reasoning_summary (last end_run);
  message = the firing Subscription.message, else Thesis.next_message }
ContextPack.risk_view = { risk_state: snapshot.state, remaining_daily_loss,
  remaining_gross_exposure, limits_version } from the latest account.risk_state
  snapshot; risk_state is mapped from RiskState.state, the other three are copied
  under the same names; nothing derived
Cursor { Scoped, last_seq, last_known_at, advanced_at }  // same txn as its triggers
LeafState { subscription_id, leaf_path, value, armed, since, last_observation_id,
  fired_event_ids? }  // agent event.state leaves: one pulse per (subscription_id, event_id);
  // kept for the subscription's life, starting with the already_matched events
Thesis { thesis_id, Scoped, agent_id, instrument_id? (required for kind instrument;
  copied into RunGrant.thesis_instrument_id), kind: instrument | scan,
  state: watching | positioned | closed, run_in_flight?: agent_run_id,
  review_due_at?, safety_handle?, safety_wake_id?, consecutive_run_failures,
  last_reasoning_ref?, last_reasoning_summary?, next_message?,
  event_triggers?: { event_id, fired_at, subscription_id, where }[]
    // event.state rows that fired its agent subs; pruned past event_ref_window_h unless
    // the event is in the event_status refs, whose attribution check uses where
  inherited_event_refs?: { event_id, fired_at }[] }
  // inherited_event_refs: the event triggers of the wake whose run minted this thesis with
  //   new_thesis, under the same window, so a scan wake cannot mint a thesis whose first
  //   open carries no event
```

### Ushko engine parameters

*config*

```yaml
// Versioned, operator-only, journaled. Example defaults, not recommendations.
// From the contract:
coalesce_quiet_s 30; coalesce_max_s 300; coalesce_max_urgent_s 10
max_review_interval_h 24; max_condition_depth 3; max_subscriptions_per_agent 50
subscription_max_ttl_d 30; wake_max_attempts 5; max_pack_observations 50
max_untrusted_excerpt_chars 2000; idempotency_ttl_h 72; max_clock_skew_ms 1000
// From the journal:
journal_heartbeat_s 5        // heartbeat(producer_id, clock_at) to the journal
// New in ushko:
eval_budget_ms 1000          // known_at -> trigger recorded
max_eval_lag_s 30; seq_gap_wait_ms 2000
delivery_fuse_s 60; delivery_budget_s 30; run_start_timeout_s 120
max_run_s 900; run_kill_grace_s 60; pack_max_age_s 300; safety_margin_s 600
// replay: run_start_timeout_s, max_run_s and run_kill_grace_s are measured on wall time
catch_up_threshold_s 60; max_wakes_per_agent_per_hour 30
max_wakes_per_thesis_per_hour 6
max_consecutive_run_failures 3; journal_outbox_alert_s 60; journal_hold_s 120
max_untrusted_excerpts_per_pack 5; subscription_message_max_chars 500
rearm_band_bps 10
event_ref_window_h 72        // RunGrant.event_refs: event triggers this recent on the thesis
event_status_cooldown_s 600  // = confirm_dwell_s in the example; bounds wakes from status flaps
ushko_cursor_checkpoint_s 60 // ushko.cursor journal entry from the committed Cursor row
bootstrap: { bootstrap_id, agent_id, instrument_id?, message (<= 500) }[]
  // operator entries; applied once per (session_id, bootstrap_id)
```

## Failure modes

| What breaks | How we notice | What happens |
|---|---|---|
| Ushko is down or restarting while the market moves. | At startup the cursor's `last_known_at` is behind the session clock; the self-check and /health report the gap. | Resume from the cursor, evaluate the missed rows in order, and send one `catch_up` wake per (`agent_id`, `thesis_id`) with `late_by_ms`, built as of now. During long outages the runtime safety nets fire, and broker-side exits protect positions throughout. |
| A sequence gap: a row commits after a higher sequence number has already been read. | The next expected seq is missing for longer than `seq_gap_wait_ms` (example 2000). | Stop advancing the cursor for that session and alert. Never skip the gap silently. When the row appears, continue in order. If the operator rules it lost, record the skip in the journal. |
| The observation stream lags or a source goes stale. | Evaluation lag over `max_eval_lag_s` (example 30), or `SourceHealth` stale or down for that source, including the account source. | Leaves on that source hold their last value, every pack carries `source_health`, and the dashboard and operator are alerted. An account source that is stale or down is alerted as the watchdog for the risk process. Review timers still fire. Acting on positions belongs to risk's stale-feed kill switch, not to ushko. |
| A wake cannot be delivered (runtime down, agent machine offline). | Runtime call errors, or no `start_run` within `run_start_timeout_s` (example 120). | Trigger the same handle again with backoff, up to `wake_max_attempts` (5). Then mark the wake `dead_letter`, alert the operator, and carry its triggers into the thesis's next wake. The safety net stays armed. Delivery retries and run retries share Wake.delivery.attempts. |
| A run hangs, fails, or never calls `end_run`. | A run in flight longer than `max_run_s` (example 900), or the runtime reports a failure. | Call `stop_run` if the runtime supports it. Release the lock on `end_run`; otherwise at `not_after` + `run_kill_grace_s`, never before `not_after`, so no live credential outlives the lock. Record the run as timeout or failed. Then re-open the wake for its next attempt (status pending, attempts + 1) and trigger the same handle, up to `wake_max_attempts`, after which it goes to `dead_letter` with an operator alert. After `max_consecutive_run_failures` (3), suspend the agent's own subscriptions and alert, keeping system subscriptions and reviews. In replay the same timeouts run on wall time (see the replay timeout decision). |
| A wake storm: a hovering level, an every-policy feed, or crafted news repeatedly matching an `observation_kind` subscription. | Wakes for one agent above `max_wakes_per_agent_per_hour` (example 30), or for one thesis above `max_wakes_per_thesis_per_hour` (example 6). | Either breach suspends the agent subscription with the most triggers on that agent or thesis (status suspended, journaled, named in the agent's next wake). System subscriptions are never suspended. |
| A crash, a re-fired Multica wakeup, or a safety net firing while ushko is up would start a second run. | At startup, windows in claimed state that already have a runtime handle; or a second `start_run` for a `wake_id`, or for a thesis with a run in flight. | Trigger the existing handle only and never create a second one. `start_run` lets the first claim for the current attempt win and tells a duplicate to end at once. A fired safety net with no run in flight, while `risk_state` is not halted or flattening, becomes a normal review wake. |
| A corporate action changes the instrument's price scale. | A split or reverse-split observation for an instrument with active price leaves. | Suspend `price_cross` leaves and `pct_move` leaves with `at_subscribe` or {price} references at the ex-date, and send a review wake on each affected thesis; never rescale. A subscription that contains any suspended leaf (a `price_cross` leaf, or a `pct_move` leaf with an `at_subscribe` or {price} reference) gets status suspended, journaled as `subscription.suspended`, and is named in the review wake. The agent replaces it by subscribing again; only the operator can resume it. `pct_move` leaves on `prev_close` keep running on the store's split-adjusted reference. `position_pnl` leaves are not suspended, because they read risk's `account.position` rows, which risk keeps consistent across the split. |
| Account events from another session reach a subscription (a paper fill shown to a live agent). | An account Observation whose `session_id` differs from the subscription's; a test asserts there are none. | Never evaluate it against that subscription. Alert the operator if the store's stream mixes sessions where a single-session filter was expected. |
| Clock skew between ushko and the store in paper or live. | `ingested_at` on new rows differs from ushko's clock by more than the contract's `max_clock_skew_ms` (example 1000). | Alert the operator and show the skew on /health. Time leaves and windows keep running on ushko's clock, which must be NTP-synced. |
| The journal is unavailable. | The oldest unacknowledged outbox entry is older than `journal_outbox_alert_s` (example 60). | Buffer entries in ushko's own PostgreSQL outbox and alert. After `journal_hold_s`, hold new wakes as held:`journal_down`, since risk rejects every intent meanwhile, then release them with `queued_ms`. |

## Build order

1. Build the cursor consumer, with gap detection, and the condition evaluator. Run them in replay against a recorded observation set, with golden tests for transitions, pulses, re-arm bands, stale holds, revisions, late rows and splits. Nothing is delivered yet. Table-driven boundary tests: `pct_move` with direction up fires at move = +`threshold_pct` and not one Dec step below; down fires at move = -threshold_pct and not one step above; either fires at both +`threshold_pct` and -threshold_pct; the validator rejects `threshold_pct` &lt;= 0. `position_pnl` compares `snapshot.unrealized_pct` or `unrealized_pnl` at exactly value for op &lt;= and &gt;=, and one Dec step on either side.
2. Add the subscription tools with validation against the contract's Condition schema, thesis ownership, `RunGrant` verification, PostgreSQL persistence, idempotency (including `idempotency_conflict`) and the journal outbox.
3. Add the coalescer, the `ContextPack` builder (passing the store's fenced excerpts through unchanged), `start_run` and `end_run` with `RunGrant` minting, timer registration with the store's replay feeder, and an in-process `WakeRuntime` with a scripted fake agent. Prove that the same inputs give the same wakes and pack hashes twice.
4. Add system subscriptions, own-action suppression, review timers, deadlines, held states and catch-up. Prove them with replay scenarios: an outage mid-session compared with an uninterrupted run, a stop hit, a kill switch, a split and a cross-session account row.
5. Add adversarial tests: injected instructions in news and filing text, fence-breaking sequences, crafted bursts of news, a crafted burst of `event.report` rows (one publisher, syndicated copies, party outlets, one official's claim echoed by many outlets and exact-tie attaches, none of which may confirm or pulse), and a foreign `thesis_id`.
6. Add the Multica `WakeRuntime` with pre-armed safety nets, retries and `dead_letter`. Measure its latency against `delivery_budget_s`, then run paper mode on live data.
7. Build the activity log and dashboard in Ushko's existing visual language: stuck theses first, then open windows with close times, then positioned theses with their next review, with the mode always visible.

## Candidates to evaluate

- **PostgreSQL**: Ushko's database today. It holds subscriptions, triggers, windows, leaf state, the cursor and the journal outbox. If the store also lives in PostgreSQL, a commit-ordered sequence (one writer assigns seq inside the committing transaction) with LISTEN/NOTIFY as a non-durable wake-up hint is the simplest transport.
- **NATS JetStream**: Candidate stream transport with durable consumers and replay from a stream sequence. Evaluate its ordering and redelivery guarantees and how it runs on Windows.
- **Apache Kafka or Redpanda**: Candidates if observation volume outgrows one database. Both are Linux-first, so this Windows farm would need a Linux host or containers, and they are heavier to run for one maintainer.
- **Multica wakeups**: The first `WakeRuntime` for paper and live. Measure create-plus-trigger latency against `delivery_budget_s`, and find out whether a run can be stopped, before paper.
- **In-process replay runner**: A `WakeRuntime` that starts the model harness directly, so replay sessions run on the simulated clock and can run in parallel.

## Open questions

- Does each thesis get its own Multica issue, so wakes land on a ticket and people can read its history there? If so, who creates it: ushko when it registers the thesis, or the run that mints it?
- Can a Multica run be stopped from outside (for `stop_run`)? `RunGrant.not_after` already ends a hung run's ability to submit intents; is a hard stop still needed to free the runner slot?
- Is Multica fast enough for urgent wakes (create plus trigger within `delivery_budget_s`)?
- Should a review wake that falls due while an equity venue is closed wait for the next session open? Crypto never closes, and broker-side exits stay live either way.
- After a split, should ushko ever rescale levels automatically, or always suspend and wake the agent, as v1 does?
- Is ushko.fm a new instance of the Ushko .NET service with a new engine, or a separate service that shares libraries (the Multica adapter, the dashboard kit)?
- World-event theses can wait a long time for the evidence to line up, but agent subscriptions last at most `subscription_max_ttl_d` (30), so each waiting thesis needs a renewal run a month, and `max_subscriptions_per_agent` (50) caps the watch list. Events also often confirm outside `entry_sessions`, so the wake on which the agent would act can come when it cannot enter. Should event subscriptions live longer, should theses become data, and should event wakes wait for the next entry session? See the World events open questions.
