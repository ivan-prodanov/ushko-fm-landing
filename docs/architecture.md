# ushko.fm system design

> A design, not a running system. Nothing here is investment advice.

ushko.fm is a trading harness. LLM agents open and close positions with no human approving each trade, and deterministic code enforces safety: agents only propose, the risk engine alone can reach the broker, and every input, decision and fill is journaled so any day can be replayed.

This folder is the full spec. The short, interactive version for people is at https://ushko.fm/architecture/.

## The map

Ushko, the trigger engine, is the coral box.

```mermaid
flowchart TB
  market["Market data<br/><small>prices, volume</small>"]
  filings["Filings, news<br/><small>what was said</small>"]
  events["World events<br/><small>what happened</small>"]
  fundamentals["Fundamentals<br/><small>what was reported</small>"]
  macro["Macro events<br/><small>releases, calendar</small>"]
  store["Point-in-time data store<br/><small>every fact stamped with when it was known</small>"]
  ushko["Ushko<br/><small>the trigger engine</small>"]
  agents["LLM agents<br/><small>read, reason, propose</small>"]
  journal["Journal and replay<br/><small>every input and fill</small>"]
  risk["Risk and execution<br/><small>the only key to the broker</small>"]
  broker["Broker<br/><small>holds the exits</small>"]
  market --> store
  filings --> store
  events --> store
  fundamentals --> store
  macro --> store
  store <-->|new data| ushko
  agents <-->|query| store
  ushko -->|wake| agents
  agents -->|subscribe| ushko
  agents -->|intent| risk
  risk -->|decision| agents
  store <-->|prices| risk
  risk -->|account| store
  risk -->|orders| broker
  broker -->|fills| risk
  ushko -->|log| journal
  agents --> journal
  risk -->|log| journal
  classDef external fill:#f4f2f8,stroke:#8a86ad,color:#1c1747
  classDef code fill:#ffffff,stroke:#1c1747,color:#1c1747
  classDef llm fill:#ecebff,stroke:#7a72e6,color:#1c1747
  classDef ushko fill:#d92f46,stroke:#b8233a,color:#ffffff
  class market,filings,events,fundamentals,macro,broker external
  class store,journal,risk code
  class agents llm
  class ushko ushko
```

## Components

| Component | Kind | What it is |
|---|---|---|
| [Market data](architecture/market.md) | Outside system | Prices, quotes, venue status and corporate actions, stamped on arrival. |
| [Filings, news](architecture/filings.md) | Outside system | Regulatory filings and news, as parsed headers plus fenced untrusted text. |
| [World events](architecture/events.md) | Outside system | Strikes, blockades, sanctions and outages, counted by code into confirmed events. |
| [Fundamentals](architecture/fundamentals.md) | Outside system | Reported financials, estimates and earnings dates, as first known. |
| [Macro events](architecture/macro.md) | Outside system | Scheduled releases, their first values and every later revision. |
| [Point-in-time data store](architecture/store.md) | Deterministic code | Append-only facts, each stamped with when it became known. |
| [Ushko](architecture/ushko.md) | Ushko · deterministic code | This is Ushko: plain code watches conditions and wakes agents. |
| [LLM agents](architecture/agents.md) | LLM agents | Read, reason, and propose order intents; never touch the broker. |
| [Journal and replay](architecture/journal.md) | Deterministic code | Append-only, hash-chained record of every input, decision and fill; starts replay and promotion. |
| [Risk and execution](architecture/risk.md) | Deterministic code | The only holder of broker keys; hard limits replace human approval. |
| [Broker](architecture/broker.md) | Outside system | Executes orders, holds positions and keeps exits resting outside the harness. |

## How the parts talk

| From | To | What travels |
|---|---|---|
| Market data | Point-in-time data store | raw data, ingested and stamped |
| Filings, news | Point-in-time data store | filings and news, ingested and stamped |
| World events | Point-in-time data store | world-event reports, ingested and stamped |
| Fundamentals | Point-in-time data store | reported figures, ingested and stamped |
| Macro events | Point-in-time data store | releases and calendar, ingested and stamped |
| Point-in-time data store | ⇄ Ushko | every new observation as it lands, plus as-of reads for context packs: Ushko asks, data comes back |
| LLM agents | ⇄ Point-in-time data store | queries, answered as of now: the agent asks, data comes back |
| Ushko | LLM agents | a wake with its context pack |
| LLM agents | Ushko | subscriptions to conditions, and start_run / end_run for each run |
| LLM agents | Risk and execution | order intents |
| Risk and execution | LLM agents | the decision: accepted, rejected or resized |
| Point-in-time data store | ⇄ Risk and execution | price checks, evidence look-ups and source health: risk asks, the store answers |
| Risk and execution | Point-in-time data store | fills, positions and risk state, written back as account observations |
| Risk and execution | Broker | bracket orders and cancels |
| Broker | Risk and execution | fills, order status and positions |
| Ushko | Journal and replay | subscriptions and wakes |
| LLM agents | Journal and replay | prompts, tool calls, intents and rationale |
| Risk and execution | Journal and replay | decisions, orders, fills and kill-switch events; the journal acks each write before risk sends an order that adds risk |

## Modes

A strategy moves from replay to paper to live. The same code runs in each; only what sits at the edges changes.

### Replay: recorded history, simulated clock and broker

The same code runs over the store's history. The store's replay feeder owns the session clock, which jumps to the earlier of the next observation's `known_at` and the next timer registered by Ushko or risk (a `deadline_at`, a review, an `expires_at`, a session open or close). The clock holds while a run is pending start or in flight, and the simulated broker charges `replay_run_latency_s` before any fill of an order that came from that run; observations after the hold queue for the next wake. Results are optimistic because the model may remember what happened after `as_of`; periods after the model's training cutoff are the least affected. LLM output is not deterministic, so a replay can be repeated exactly only by re-running it from the journal with the recorded model responses, which is how code changes are regression-tested.

| Part | In this mode |
|---|---|
| Market data | not connected. The store releases recorded bars, quotes and corporate actions in `known_at` order. |
| Filings, news | not connected. The store releases recorded filings and news, with their untrusted text, as of their `known_at`. |
| World events | not connected. The store releases recorded `event.report`, `event.state` and `source.health` rows in `known_at` order. `event.state` rows come only from the series `ReplaySessionConfig.events_rules_version` pins (`live` or a re-derived `rules_version`), and the fold is never re-run. |
| Fundamentals | not connected. Reported figures appear as first published; restatements appear only after their own `known_at`. |
| Macro events | not connected. First releases and the calendar appear as known at the time; revisions appear only after their own `known_at`. |
| Point-in-time data store | read-only history behind the as-of gate. Account observations are written only into this replay session. |
| Ushko | the same code on the simulated clock. Deadlines and review wakes fire in simulated time, and wakes go to a local run launcher instead of a Multica wakeup. |
| LLM agents | the same `agent_version` with the same tools: store queries, subscribe, cancel and `submit_intent`. Agents have no web or other outside tool, which would leak the future. Queries cannot see past the clock, but the model's memory can. |
| Risk and execution | the same checks and `limits_version`, with the simulator as its broker adapter. |
| Broker | a simulator. Limits fill on trade-through; an intent's orders fill only against intervals starting at or after `created_at + replay_run_latency_s`; a gapped stop fills at the first price beyond the stop; a bar spanning stop and target fills the stop first; fill size &lt;= bar volume x `sim_max_bar_participation_pct` / 100; plus `sim_slippage_bps` (5). Fees come from a configured table, and every Fill is marked `simulated`. |
| Journal and replay | a replay session, from which the promotion report is computed. |

**Move on when:** the journal-derived report for this `agent_version` passes the gates in journal's `PromotionGates`: `replay_to_paper.min_trading_days` (250), `replay_to_paper.min_closed_theses` (30), `replay_to_paper.max_drawdown_pct` (8), `replay_to_paper.lookahead_violations` (0) and `replay_to_paper.static_universe_allowed` (false), so a session run on a static hand-picked instrument list cannot pass. Ranges after the model's training cutoff are preferred. Drawdown is computed on `capital_base`, and the loader rejects a gates file whose drawdown gate is not strictly below the session's `max_drawdown_pct`. The values are journal's examples, set by the owner, not recommendations; the operator records the promotion as a journaled `config.change`.

### Paper: live data, no real money

Paper uses the live feeds, the wall clock, real wakes through Multica, and real model latency and outages. Orders go to a paper account, a broker sandbox, or the simulator fed with live prices. It is the first test the model cannot pass by remembering the future.

| Part | In this mode |
|---|---|
| Market data | the live feed, with `known_at` set to our receipt time. |
| Filings, news | the live filings and news feed, with `known_at` set to our receipt time. |
| World events | the live event feed, with `known_at` set to our receipt time, folded into the `live` series of `event.state` rows under the live `rules_version`. |
| Fundamentals | the live fundamentals feed, with `known_at` set to our receipt time. |
| Macro events | the live macro feed and calendar, with `known_at` set to our receipt time. |
| Point-in-time data store | live ingest, building new history that later replays can use. |
| Ushko | the same code on the wall clock, with wakes delivered as Multica wakeups. |
| LLM agents | the same `agent_version` that passed replay. |
| Risk and execution | the same limits, with the broker adapter pointed at the paper account or sandbox. Risk is still the only holder of those credentials, which are separate from the live ones. |
| Broker | a paper account or sandbox. Sandboxes often fill more generously than a real market (no queue position, idealized partial fills), so their fills are compared with the simulator's on the same prices. |
| Journal and replay | a paper session, with daily reports. |

**Move on when:** the paper report passes the gates in journal's `PromotionGates`: `paper_to_live.min_trading_days` (20), `paper_to_live.min_closed_theses` (10), `paper_to_live.max_drawdown_pct` (6) on `capital_base`, `paper_to_live.min_wake_success_pct` (99), `paper_to_live.drills_passed_required` (the failure drills, passed on this build), and `paper_to_live.max_replay_paper_gap_pct` (5) against a replay re-run over the paper period's own recorded data. The values are journal's examples, set by the owner, not recommendations. The operator records the promotion as a journaled `config.change`, which is a system control, not a trade approval.

### Live: real orders, same code

Live is identical to paper except for the broker adapter and its credentials. Risk runs on a host separate from the agent PCs, and the agent PCs hold no broker credentials and have no network path to the broker API. Any change to prompt, model, tools or parameters creates a new `agent_version`, which starts again at replay.

| Part | In this mode |
|---|---|
| Broker | the live account. Its credentials exist only inside risk. |
| Risk and execution | the live `limits_version`, reconciling with real positions every `recon_interval_s` (60), at startup and on reconnect. |
| LLM agents | only an `agent_version` promoted to live. Risk rejects intents whose `RunGrant.agent_version` is not in the live `cleared` list, except risk-reducing intents from a version in the live `wind_down` list (`AGENT_NOT_CLEARED`). |
| Journal and replay | a live session. Every decision and order is fsynced to risk's local outbox before it is sent; risk-increasing entry legs are sent only after the journal acks `order.pending_send`, and everything ships to the journal in order. |
| World events | the same live event feed and `live` series as paper. A rules change is a journaled `config.change` that re-folds open events; for a strategy that uses events, `live_alert.events_rules_version_match` alerts the operator until it is tested under the new rules. |

**Stays live while:** Live is the last stage, so these gates decide whether a version stays live. The journal checks `PromotionGates` `live_alert.drawdown_pct` (5) on `capital_base`, `live_alert.kill_switch_events_per_30d` (1) and `live_alert.max_paper_live_gap_pct` (5) against paper. Breaking a gate writes a `gate_result` and raises a `live_alert`; the operator demotes the `agent_version` to paper with a journaled `config.change`. Meanwhile risk's own hard limits and kill switch keep applying. Demotion moves the version to the live `wind_down` list in risk's `agent_registry`. Its open live positions keep their broker-held exits, and risk accepts from it only `reduce`, `close`, `cancel_entry` and stop-tightening `modify_exits` until they are closed. Returning to live requires passing the paper gates again.

## Walkthroughs

- [One trade on XYZ, start to finish](architecture/walkthroughs.md#one-trade-on-xyz-start-to-finish)
- [Event-triggered trade: a confirmed strike, buy an oil ETF](architecture/walkthroughs.md#event-triggered-trade-a-confirmed-strike-buy-an-oil-etf)
- [A false event confirms and is then disputed](architecture/walkthroughs.md#a-false-event-confirms-and-is-then-disputed)
- [Stale market data feed](architecture/walkthroughs.md#stale-market-data-feed)
- [Oversized or out-of-universe order, including prompt injection](architecture/walkthroughs.md#oversized-or-out-of-universe-order-including-prompt-injection)
- [Daily loss limit hit (kill switch)](architecture/walkthroughs.md#daily-loss-limit-hit-kill-switch)
- [Broker disconnect with an open position](architecture/walkthroughs.md#broker-disconnect-with-an-open-position)
- [Ushko restarts mid-burst](architecture/walkthroughs.md#ushko-restarts-mid-burst)
- [Revised macro number (as-of correctness)](architecture/walkthroughs.md#revised-macro-number-as-of-correctness)
- [Stock split while a bracket is open](architecture/walkthroughs.md#stock-split-while-a-bracket-is-open)
- [Risk's local outbox fails with a working entry (no native brackets)](architecture/walkthroughs.md#risks-local-outbox-fails-with-a-working-entry-no-native-brackets)

## The shared contract

[The contract](architecture/contract.md) holds the glossary, the hard limits and every shared record. When a component spec disagrees with it, the contract wins.
