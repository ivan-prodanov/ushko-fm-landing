# World events

**Outside system** · Strikes, blockades, sanctions and outages, counted by code into confirmed events.

The world-events source turns reports of strikes, blockades, sanctions and outages into matchable rows. In v1 a bought feed supplies one record per source story, and deterministic code in the store's ingest layer counts them into `event.state` rows: a closed type, registry codes for actors, targets and location, a computed severity, a status, and how many independent groups confirm it. Ushko matches only those fields, so a broad watch such as 'any confirmed strike, seizure or blockade on the Hormuz route' is one `observation_kind` condition whose cost follows news volume, not the number of theses, and the agent decides on each wake whether to trade. Five rules hold. R1: nothing confirms alone, whether one publisher, one vendor record or one extractor run. R2: fields derived from text may only remove weight, never add it. R3: every matchable value is corroborated, not just the event. R4: fail toward no trade. R5: risk bounds the loss per event, keyed on what ushko signs and the agent cites.

[← System design overview](../architecture.md)

## Responsibilities

- Take the vendor's structured event feed by stream or poll from a stored cursor (last vendor sequence or record id), and resume from it after downtime. Write every vendor source record as an `event.report` row: an edit is a new revision, and a deletion is a revision with `withdrawn` true, never a delete.
- normalize() maps vendor values into the store's declared types: the vendor category through the versioned taxonomy map into one of the 18 `event_type` values, vendor entity ids into registry actor codes, locations into ISO 3166-1 alpha-3 and region codes, and the publisher into `publisher_code`. Mapping is by vendor id or code, never by matching names. A category on the map's ignore list is dropped without alert and metered apart. A category in neither list is a schema reject: the raw record is quarantined for remapping and counts toward `schema_reject_alert_pct`. An unknown entity is dropped from that report. Nothing is guessed.
- Store vendor confidence, novelty and 'verified' fields raw in `vendor_scores` and ignore them. Weight comes only from publisher metadata in the store's publisher registry.
- Fold reports into events with the aggregator, deterministic code in the store's ingest layer. In the same sequencer transaction as each report it attaches the report to the nearest compatible event, recomputes each publisher group's position and the counted groups, keeps only the matchable values and severity levels whose own supporting groups meet `min_groups`, `min_tier1_groups` and `min_hq_countries`, and writes an `event.state` revision when the status, a whitelisted field or a confirmation step changes.
- Run the confirmation dwell on the session clock. An event becomes `confirmed` only after the rule has held for `confirm_dwell_s` with `SourceHealth(events)` ok throughout, as recorded in `source.health` rows; the timer writes that revision. A stale feed restarts the dwell after it recovers.
- Rebuild the aggregator's state (open events and running dwells) on restart by re-running the fold over the reports and `source.health` rows of events not yet closed; a closed event is rebuilt the same way when a revision of one of its reports arrives. At a live `rules_version` change, re-fold each open event under the new rules at the change's `known_at`.
- Use the operator-curated code lists (actors, regions, event types, target kinds) that the store's admin path publishes as `event.code` rows. They are operator data, not vendor data on `events-store`. normalize() and ushko check codes against them, and agents find them with `get_observations`.
- Read the publisher registry (group, tier, headquarters country, affiliations, syndication), which the store keeps as versioned, point-in-time operator config in its admin log and never shows to agents.
- Report adapter liveness (connected, last message, last gap), from which the store derives `SourceHealth(events)` on `last_liveness_at` and writes a `source.health` row at each status change.
- Backfill from the vendor's point-in-time archive with `known_at` = vendor first-publish + `backfill_known_at_lag_s` and `pit_quality` estimated, and start recording live on day one.
- Meter the ingest dashboard: `confirmation_lag_s`, unmapped, ignored and unresolved-entity rates, the tie and split rates, party share, the confirmation rate against its paper baseline, and the thesis instrument's move between `first_reported_at` and `confirmed_at`.

## Inputs

| From | What |
|---|---|
| event vendor (outside the harness) | Structured event records by stream or poll: record id and version, the vendor's event key, cluster id and retraction flag, its category, modality, sourcing, actors, targets, location, casualty and damage fields, and per-source provenance (publisher id and the vendor's timestamps). Confidence and novelty scores arrive too and are stored raw. |
| [Point-in-time data store](store.md) | The publisher registry, the actor and region registries, the taxonomy map, `EventRulesConfig`, `event.code` and `source.health` rows, and earlier `event.report` and `event.state` rows, read inside the store's ingest layer, as fundamentals reads filing headers, so no store-to-events edge is needed. |

## Outputs

| To | What |
|---|---|
| [Point-in-time data store](store.md) (events-store) | `event.report` rows (trust structured, text-derived fields marked `derived_from_untrusted`), one per vendor source record and revision. No condition can match them. |
| [Point-in-time data store](store.md) (events-store) | `event.state` revisions (trust structured, `fact_key` = (series, `event_id`), series `live`), written by the aggregator in the transaction of their causing report or by the dwell timer. The only matchable event kind. |
| [Point-in-time data store](store.md) (events-store) | Adapter liveness and cursor position, from which the store derives `SourceHealth(events)` and writes `source.health` rows. |

## Carried over from Ushko

- Stream or poll from a stored cursor: remember the last vendor sequence or record id and resume from it after downtime, as Ushko does for Jenkins and Gerrit.
- Leave burst handling downstream: the adapter records every report, the aggregator writes a revision only when something matchable changes, and ushko's one pulse per (`subscription_id`, `event_id`) and its coalescing turn a burst into one wake.

## Design decisions

1. Buy the event feed for v1. A vendor must pass every gate: (a) per-source provenance on every record (publisher id, record id and the vendor's timestamps), without which its events can reach `reported` but never `confirmed`; (b) stable record ids, with edits sent as versions and deletions flagged; (c) a point-in-time archive as produced live and never re-scored, or versioned re-scores with the originals kept; (d) coverage of many independent publisher groups, including at least 3 tier-1 wires; (e) a geopolitical taxonomy that maps onto our 18 types; (f) modality flags (asserted, denied, speculative); (g) a licence for automated trading use, storage for replay, retention as long as pinned evidence, derived rows that survive termination, and sending the structured fields to our LLM provider. If no vendor passes (a), bring the v2 extractor forward. GDELT and ACLED are used offline to measure recall, never as a trigger.

   *Why:* Replay needs history: the gates ask for 250 trading days and 30 closed theses after the model's cutoff, and event theses are rare. An archive recorded live can supply that. Re-extracting archived news cannot, because a model fills in actors and casualties from memory, and backfilled news may be the edited version. The news licence defaults to `llm_allowed` false, and one maintainer cannot run an eval set, a backfill and a replay for every extractor version. We still recount the per-source records ourselves and ignore vendor scores, so the confirmation rule stays ours and auditable. The store's `llm_allowed` covers only text, so gate (g) is checked at procurement, not by a new store flag.

2. World events is the fifth source on the ingest row, kind Outside system, with one new ingest edge, `events-store`, recorded as a contract change. The adapter and the aggregator are deterministic code in the store's ingest layer, and they read registries and earlier reports inside the store, so there is no store-to-events edge. There is no edge to or from ushko, agents or risk: they see events on `store-ushko`, `agents-store` and `store-risk`. `Observation.source` gains 'events'. `SourceHealth(events)` is judged on liveness, like filings, and never trips the kill switch. v1 runs no LLM of ours anywhere in ingest.

   *Why:* Every consumer already reads the store, so one ingest edge reaches all of them and no consumer gains a new input path. Folding inside the ingest layer gives the aggregator the sequencer's order and `known_at`. Silence is normal for world events, so liveness, not data age, says whether the feed works. No LLM of ours runs at ingest, but the vendor's extraction is still machine reading of untrusted text, and its output is now matchable: the risk that filings decision 1 warns about. R1 to R3 and risk's per-event bounds are the defence, not the absence of a model.

3. Three event kinds, all trust structured, with every field computed from text marked `derived_from_untrusted`. `event.report`: one row per vendor source record; no condition can match it, and the validator refuses it in kinds. `event.state`: the aggregated event, `fact_key` = (series, `event_id`), each change a new revision; the only matchable kind. `event.code`: operator-curated code lists that the store's admin path publishes as point-in-time rows; not matchable. The store also writes a `source.health` row (source events) at each `SourceHealth(events)` status change; not matchable either. No new trust value is added. Ushko matches `event.state` only on whitelisted paths, and a leaf on an instrument thesis must require `status = confirmed` and an actor, target, location or region (see Ushko).

   *Why:* `ContextPack.recent_observations` carries structured rows only, so a new trust value would drop event rows from packs; the store's field-level `derived_from_untrusted` flag already shows which values text can move. Keeping single reports unmatchable means no condition can fire on one publisher (R1). Code lists as rows let agents find codes with `get_observations`, so no new tool is needed. Health as rows lets the fold and replay apply the same health rule as live.

4. `event_type` is a closed, versioned list of 18 types with no `other`. The taxonomy map sends each vendor category to a type or to its ignore list. An ignored category is dropped without alert and metered apart. A category in neither list is a schema reject: the raw record is quarantined for remapping and counts toward `schema_reject_alert_pct`, and above it `SourceHealth(events)` is stale, as for any source. Only asserted reports form an event or count toward confirmation; denied reports count as denials; threatened and hypothetical reports are stored and count for nothing. Actors and targets are registry codes: ISO 3166-1 alpha-3 for states (`IRN`, `YEM`), `NSA.<NAME>` for non-state groups and `IGO.<NAME>` for international bodies, each with a `home_country`. An unknown entity is dropped from that report, which can still count toward the event but never toward any code. `location_country` is alpha-3, `regions` is a closed list (`HORMUZ`, `BAB_EL_MANDEB`, `RED_SEA`, `SUEZ`, ...), and `target_kinds` is military, energy, shipping, civilian, government or financial. No payload carries coordinates. The publisher registry (`publisher_code`, `group_id`, tier 1, 2, 3 or excluded, `hq_country`, `affiliated_codes`, `syndicates_from`) is store-owned operator config. An unknown publisher is tier 3; press-release wires, social media and blogs are excluded.

   *Why:* Conditions can match only closed values, and a code cannot carry a sentence. An `other` bucket would let anything an attacker invents reach a matchable row. The ignore list keeps a broad vendor taxonomy from raising the drift alert on every record, so only a category we have never seen marks the feed stale (R4). Dropping what we cannot resolve fragments events instead of inventing weight (R2). Coordinates would bring fuzzy geometry that is hard to replay exactly. The registry decides who counts, so it must be data we control and can read as of any past time.

5. Severity (1 to 5) is computed by code from report inputs (`casualty_band`, `target_kinds`, `scope`, `disruption_ongoing`, `regions`, `event_type`), never taken from the vendor or a model. A counted group whose position is asserted takes its level from its latest eligible asserting report, so a correction downward lowers it. The event's severity is the highest level whose supporting groups alone meet `min_groups`, `min_tier1_groups` and `min_hq_countries`. Severity is absent for `coup`, `leader_removed`, `ceasefire`, `peace_agreement`, `sanctions_imposed`, `sanctions_lifted`, `export_restriction` and `tariff_imposed`; a `severity` leaf on them is false.

   *Why:* A vendor or model score is a number an attacker can move by writing text. Taking each group's latest report, and requiring independent, diverse support for a level, means one outlet's exaggeration cannot raise it or keep it raised (R2, R3). So `severity >= 3` means three independent groups, at least one tier 1, in two countries, currently report at least that much damage.

6. Confirmation rule, versioned in `rules_version` (values are examples in `EventRulesConfig`). A report is eligible when its publisher is tier 1 or 2, its modality is asserted or denied, its sourcing is not unattributed, and it is not a party report. A party report comes from a publisher whose `affiliated_codes` meet the event's candidate actor or target sets, or the `home_country` of an `NSA.` or `IGO.` code in them. The test runs at every recount, so a report moves to `party_reports` when a new actor joins the sets. Each publisher group (registry `group_id`, collapsed by `vendor_cluster_id` and `syndicates_from`) has one position: its latest eligible report, which is asserted, denied, or withdrawn when that report's latest revision has `withdrawn` true. The position counts toward one counted group: its own for `own_reporting`; the cited outlet's for `cites_outlet`, only when that outlet is tier 1 or 2; the cited official's (`cited_official_code`) for `cites_official`, zero when the code is unresolved, and a party report when the code or its `home_country` is in the candidate sets. So one publisher group adds at most one counted group, and collapsing only lowers the count. A counted group's position is the latest of the positions that count toward it. A counted group's tier and country are its publisher's; an official's group is tier 1 when a tier-1 group's position counts toward it, and its country is the official's state or `home_country`. `confirmations` counts groups whose position is asserted, `denials` those denied and `withdrawals` those withdrawn. A matchable value (each actor, target, region and target kind, and `location_country`) is kept only when the asserting groups that name it alone meet `min_groups` (3), `min_tier1_groups` (1) and `min_hq_countries` (2). `confirmed` requires the same three thresholds over all asserting groups, no tier-1 group whose position is denied, and all of that held for `confirm_dwell_s` (600) with `SourceHealth(events)` ok throughout. Near-duplicate text hashing applies only where the licence lets us store text. Vendor confidence, novelty and 'verified' fields are ignored.

   *Why:* R1: one publisher, one syndicated story, one spokesman's claim or one vendor record cannot confirm. R3: a value needs the same independent, diverse support as the event, so 'Iran strikes Yemen' cannot rest on one outlet's word or on outlets from one country. Parties to a conflict, their outlets and their officials have reasons to claim or deny, so their reports never count; testing against the event's sets, not the report's own codes, catches an outlet that omits its own side. Weight comes from publisher metadata, and text-derived fields can only move or zero a group's one position, never multiply it (R2). Denials and withdrawals are positions, so they can move a confirmed event to `disputed`. The dwell gives denials and corrections time to arrive before anything trades (R4).

7. Identity with no merges. A report from a tier-1 or tier-2 publisher is compatible with an open event when the `event_type` is equal; its `location_country` is in the event's candidate set or empty; its actors meet the candidate actors or are empty; its targets meet the candidate targets or are empty; and its `occurred_at` is within `identity_window_h` (36 h; at day precision, 1 day more) of the event's `event_time`. The candidate sets are every code named by the event's attached tier-1 or tier-2 reports. A compatible report attaches to the nearest event: smallest |`occurred_at` - `event_time`|, then most shared codes. Only on an exact tie does it count toward none; it is then stored and metered. A report with no `occurred_at` attaches to nothing and opens nothing. An eligible asserted report that counts toward a counted group and has no compatible event opens a new event and writes its first revision. Reports from other publishers are stored for audit and never open or steer an event. There are no merges and no splits in v1. An event closes to new reports `event_close_after_h` (72) after its last eligible report; closing is derived from time and writes no row, and revisions of reports already attached still update it. `event_id` = evt_ + 26 base32 characters of hash(first eligible report's `observation_id`), fixed when the event opens.

   *Why:* A wrong merge could add one event's groups to another and inflate it, so v1 never merges. A wrong split is not harmless: under R5 the same story under two `event_id`s gets two per-event caps, two `fire_policy` every wakes and two adds. `max_total_open_risk_pct` still bounds that, and a cap per cluster is an open question. Nearest-event attachment keeps one decoy report from starving a real event, and an exact tie still counts toward none (R2). Anchoring the window on `event_time`, not on the latest report, keeps an ongoing campaign from folding into one event forever, though strikes within `identity_window_h` of each other still join one event. An id derived from the first eligible report is stable and replays exactly.

8. Statuses: `reported` (at least 1 asserting group, rule not met), `confirmed` (rule met), `disputed`, and `retracted` (terminal). `confirmed` goes to `disputed` whenever the rule's thresholds stop holding: a tier-1 group's position becomes denied, denials or withdrawals drop the asserting groups, tier-1 groups or countries below their minimums, or the vendor sets its own retraction flag. `disputed` returns to `confirmed` when the rule holds again for a fresh dwell. `reported` or `disputed` goes to `retracted` when at least `retract_min_groups` (2) counted groups are denying or withdrawn and fewer than `min_groups` assert. A revision is written on every status change (with `status_change` { from, to }), on every change to a matchable value or severity, and when `confirmations` crosses a value in `revision_confirmation_steps` (2, 3, 5, 8, 13); a count change alone writes nothing else, so an event typically has about 15 revisions. Nothing is ever silently un-confirmed, and a later revision never retracts a wake already sent.

   *Why:* A revision per report would make ushko's cost follow news volume per event. Writing each status change as its own row lets the `event_status` system subscription wake an agent on a dispute, and lets replay see exactly when each status was known.

9. Point in time. An `event.report`'s `known_at` is assigned by the sequencer at receipt; vendor times are stored and never used. The aggregator runs inside the sequencer transaction of its causing report, so the `event.state` revision gets the same `known_at` and the next `stream_seq`; a revision written by the dwell timer gets the timer's session-clock time. The fold only appends and is a pure function of the reports and `source.health` rows in (`known_at`, `stream_seq`) order, the registries as of each step, the dwell timers on the session clock and `rules_version` = hash(fold code, taxonomy map, thresholds). Registry edits are forward-only point-in-time data stamped `registry_version`, so a new militia code does not create a new `rules_version`. Every `event.state` row has a series: `live` for live-recorded rows, whatever `rules_version` they carry, or the `rules_version` a series was re-derived under offline. Paper and live read `live`; replay reads the series `ReplaySessionConfig.events_rules_version` pins and never re-folds. At a live `rules_version` change the aggregator re-folds each open event from its reports under the new rules at the change's `known_at`, and any dwell the new rules need starts then; wakes already sent are never retracted. A series re-derived from live-recorded reports is `pit_quality` exact; one built from a vendor backfill is estimated. `event_time` is the first eligible `occurred_at`, clamped to no later than `first_reported_at`; it anchors the identity window and is otherwise for information.

   *Why:* The same rows then give the same events in live, paper and replay, and a later threshold change cannot rewrite what a past session saw. Keeping the series in `fact_key` stops the as-of read from mixing two rule sets, and keeping every live row in one series means a rules change never hides an open event from agents, `EvidenceLookup` or `event_status`. Recording health as rows makes the dwell's health clause and risk's `SourceHealth(events)` check replayable. Pinning the series ties each strategy report to the rules it traded under.

10. Backfill from a vendor archive sets `known_at` = vendor first-publish + `backfill_known_at_lag_s` with `pit_quality` estimated. A replay session that reads it needs `pit_min` estimated, and it is flagged in `session.started` and in the `StrategyReport`. Live recording starts on day one.

   *Why:* Vendor first-publish times are self-reported, so backfilled event history is at best estimated. Event strategies are the most exposed to model memory, because the model knows how a conflict went, so the rule that gates count only windows after the model's cutoff matters most here.

11. Event theses trade the follow-through over hours to weeks, never the headline. From the first flash to the third independent group takes minutes to tens of minutes for major events, and hours or never for murky ones. Then come the 10-minute dwell, coalescing, delivery and a run of up to 300 s, so when the agent decides to enter, the entry typically lands 20 to 50 minutes after the first headline while the venue is open. Most world events happen outside a venue's `entry_sessions`: an entry then gets `VENUE_CLOSED`, and a `once` subscription has already fired. The agent should subscribe a time trigger at the open; the next run's `RunGrant` still carries the event while it is within `event_ref_window_h`.

   *Why:* That delay is the price of R1 and R4. A harness that traded the first headline would trade whatever one outlet, or one attacker, said first.

12. Risk bounds the loss per event, keyed on what ushko signs and what the agent cites (R5). `RunGrant.event_refs` lists the events whose `event.state` rows fired an agent subscription on the thesis, or that the minting wake passed on as `Thesis.inherited_event_refs`, within `event_ref_window_h` (72) of `start_run`. Risk adds the `event_id` of every `event.state` row cited in `OrderIntent.evidence`; citing can only add checks. It records the union as the thesis's event set at the first accepted open and on each accepted add. It rejects an open or add when any event in that union is not `confirmed` as of `received_at`, or `SourceHealth(events)` is not ok (`EVENT_UNCONFIRMED`). It caps each event's usage at `max_open_risk_per_event_pct` (`EVENT_EXPOSURE`): over the theses whose event set contains it, open quantity at risk from entry to stop, plus working entries, plus realized net loss since each thesis recorded the event. Every `mark_interval_s` it cancels working entries whose events are no longer `confirmed`. Ushko wakes the agent urgently through an `event_status` system subscription when a referenced event is disputed or retracted, or stops matching the where that fired it. Nothing closes a position automatically: the agent decides, and the broker-held stop is the hard bound. A thesis whose intents carry no event ref and cite no event row is bounded only by the general limits, such as `max_total_open_risk_pct`.

   *Why:* An agent can cite any evidence, but it cannot forge a signed grant, and citing an event only adds checks. Counting risk from entry to stop and realized losses, not risk at the mark, means stop-outs and adverse moves do not free the cap, so one fake event that gets through costs at most about 1.5% of equity if stops fill at their prices. Gaps through stops, and a split that records the event under two `event_id`s, are the residual, and `max_total_open_risk_pct` (5) and `max_daily_loss_pct` (2) still apply. Cancelling unfilled entries keeps a GTD entry from filling after a dispute when no run acts, for example at the daily cost cap (R4). A faked retraction can only make agents reduce or lose an entry.

13. v2 adds an extractor as a second key, not a replacement; v1 specifies it only. It is a sandboxed LLM with no tools that reads licensed news and can only output `EventReportPayload`, with `producer` extractor. It becomes its own LLM-kind node with an edge from the store. Each call is recorded once at ingest (pinned model, request and response blobs by hash); if the served model differs, no report is written, and replay never calls it. Reports about events before the model's training cutoff are marked contaminated. Entry-grade confirmation then needs the rule met separately on vendor reports and on extractor reports.

   *Why:* An attacker would then have to fool two pipelines, and a vendor fault would no longer hit us alone. Recording at ingest keeps replay deterministic, and marking pre-cutoff reports stops the model's memory from filling in fields that live extraction could not have known.

## Interfaces

### EventType and code formats

*record*

```ts
// Closed, versioned lists (taxonomy_version). There is no 'other' type.
type EventType =
  | 'strike' | 'ground_assault' | 'naval_attack' | 'shipping_attack' | 'ship_seizure'
  | 'blockade' | 'terror_attack' | 'cyber_attack' | 'coup' | 'leader_removed' | 'ceasefire'
  | 'peace_agreement' | 'sanctions_imposed' | 'sanctions_lifted' | 'export_restriction'
  | 'tariff_imposed' | 'supply_outage' | 'natural_disaster';       // 18 types
type EventId = Id;       // evt_ + 26 base32 characters of a hash; not a ULID; fits Code
type Alpha3 = string;     // ISO 3166-1 alpha-3, e.g. IRN, YEM; a store typed format
type ActorCode = string;
  // a state's Alpha3, NSA.<NAME> for a non-state group, IGO.<NAME> for an international
  // body; NSA and IGO codes carry home_country in their event.code row
type RegionCode = 'HORMUZ' | 'BAB_EL_MANDEB' | 'RED_SEA' | 'SUEZ' | 'BLACK_SEA'
  | 'TAIWAN_STRAIT' | 'MALACCA' | 'PERSIAN_GULF' | string;
  // closed list published as event.code rows; each region has a chokepoint flag
type TargetKind = 'military' | 'energy' | 'shipping' | 'civilian' | 'government' | 'financial';
type EventStatus = 'reported' | 'confirmed' | 'disputed' | 'retracted';
// No payload carries coordinates. Display names live in operator config, never in payloads.
```

### EventReportPayload

*record*

```ts
// Observation.payload for kind "event.report"; source events; trust = structured.
// One row per vendor source record. vendor = the event vendor's id; vendor_ref =
// vendor_record_id; fact_key = (vendor, vendor_record_id). An edit is a new revision; a
// deletion is a revision with withdrawn = true. No condition can match this kind: the
// validator refuses it in kinds.
// du = marked derived_from_untrusted in the schema (the producer computed it from text).
// Code = ^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$
{
  vendor_record_id: Code; vendor_version?: Code
  vendor_event_key?: Code             // stored, never used for identity
  vendor_event_retracted?: boolean    // the vendor's retraction flag for its event key
  vendor_cluster_id?: Code            // the vendor's syndication cluster; collapses groups
  publisher_code: Code                // from the vendor's provenance, not from text
  syndicated: boolean                 // vendor flag; a copy joins its source's group
  event_type: EventType               // du; an unmapped category writes no report
  modality: 'asserted' | 'denied' | 'threatened' | 'hypothetical'      // du
  sourcing: 'own_reporting' | 'cites_outlet' | 'cites_official' | 'unattributed'  // du
  cited_publisher_code?: Code         // du; set for cites_outlet
  cited_official_code?: ActorCode     // du; set for cites_official: the state, NSA or IGO
                                      // whose official is quoted; unresolved: counts zero
  actors: ActorCode[]                 // du; entities not in the registry are dropped
  targets: ActorCode[]                // du; same rule
  location_country?: Alpha3           // du
  regions: RegionCode[]               // du
  target_kinds: TargetKind[]          // du
  casualty_band: 'none' | '1-9' | '10-99' | '100+' | 'unknown'        // du
  scope: 'single_site' | 'multi_site'                                // du
  disruption_ongoing: 'yes' | 'no' | 'unknown'                       // du
  occurred_at?: Ts; occurred_precision?: 'minute' | 'hour' | 'day'   // du; absent: the
                                      // report joins and opens no event
  text_hash?: Code                    // near-duplicate hash; only where the licence lets us store text
  withdrawn: boolean                  // set by a revision, never a delete
  vendor_published_at?: Ts            // stored, never used as known_at
  vendor_scores?: { confidence?: Dec; novelty?: Dec; verified?: boolean }  // du; raw, ignored
  taxonomy_version: Code; adapter_version: Code
  producer: Code                      // "vendor:<id>"; v2 adds "extractor"
}
// Observation: known_at = sequencer receipt; event_time = occurred_at if present, else
// known_at, never later than known_at; instrument_id and text_ref absent.
```

### EventStatePayload

*record*

```ts
// Observation.payload for kind "event.state"; source events; trust = structured.
// vendor = events.aggregator; vendor_ref = event_id; fact_key = (series, event_id), where
// series is the ObservationRow field: live, or the rules_version of a re-derived series.
// Each change is a new revision with supersedes set. The only matchable event kind;
// [w] marks where-paths. du = marked derived_from_untrusted.
{
  event_id: EventId               // [w] evt_ + hash(first eligible report's observation_id)
  event_type: EventType           // [w] du
  status: EventStatus             // [w]
  status_change?: { from: EventStatus; to: EventStatus }
    // [w] as status_change.to; only on revisions where the status changes
  actors: ActorCode[]             // [w] du; only codes whose asserting groups alone meet
                                  //   min_groups, min_tier1_groups and min_hq_countries
  targets: ActorCode[]            // [w] du; same rule
  location_country?: Alpha3       // [w] du; same rule
  regions: RegionCode[]           // [w] du; same rule
  target_kinds: TargetKind[]      // [w] du; same rule
  severity?: 1 | 2 | 3 | 4 | 5    // [w] du; highest level whose supporting groups meet the
                                  //   same rule; absent: a severity leaf is false
  confirmations: number           // [w] counted groups whose position is asserted
  tier1_confirmations: number     // [w] of those, tier-1 groups
  hq_countries: number            // distinct countries among asserting groups
  denials: number                 // counted groups whose position is denied
  withdrawals: number             // counted groups whose position is withdrawn
  party_reports: number           // reports from affiliated publishers or a party's officials
  first_reported_at: Ts           // known_at of the first eligible report
  confirmed_at?: Ts               // session clock when the dwell completed
  counted_report_ids: Id[]        // <= 20 observation_ids: each counted group's position report
  rules_version: Code             // hash(fold code, taxonomy map, EventRulesConfig)
  registry_version: Code          // registries as of this revision
}
// A position is a publisher group's latest eligible report; it counts toward one counted
// group (its own, a cited outlet's or a cited official's). Weight comes from publisher
// metadata only; du fields can only move or zero a position (R2). Written on a status
// change, a change to a matchable value or severity, or confirmations crossing a
// revision_confirmation_steps value; counts are as of the latest revision.
// Observation: known_at = the causing report's known_at, or the dwell timer's time;
// event_time = first eligible occurred_at, clamped to <= first_reported_at; it anchors the
// identity window; instrument_id absent.
```

### EventCodePayload

*record*

```ts
// Observation.payload for kind "event.code"; source events; trust = structured. Not matchable.
// Operator data, written by the store's admin path, not sent by the vendor on events-store.
// vendor = operator; vendor_ref = list:code; fact_key = (list, code).
{
  list: 'actor' | 'region' | 'event_type' | 'target_kind'
  code: Code                      // e.g. IRN, YEM, NSA.<NAME>, IGO.<NAME>, HORMUZ, strike
  actor_kind?: 'state' | 'non_state' | 'igo'      // list actor
  home_country?: Alpha3           // NSA and IGO codes
  chokepoint?: boolean            // list region; used by severity level 5
  status: 'active' | 'retired'    // a retired code still resolves for older rows
  registry_version: Code
}
// Display names stay in operator config. Agents find codes with
// get_observations(kinds: [event.code]); ushko checks leaf codes against these rows as of
// subscribe time (unknown_code). Edits are forward-only: a new code is known from its
// publication, never backdated.
```

### source.health row (events)

*record*

```ts
// Observation.payload for kind "source.health"; source events; trust = structured.
// Written by the store at each SourceHealth(events) status change, not by the vendor.
// vendor = store; fact_key = (source, feed). Not matchable: the validator refuses it in kinds.
{
  source: 'events'
  feed: Code
  status: 'ok' | 'stale' | 'down'
  last_liveness_at: Ts
  cause: 'liveness' | 'schema_reject'   // what moved the status
}
// known_at = the change's sequencer time. The fold reads these rows for the dwell's health
// clause. In replay the store derives SourceHealth(events) from the latest row as of the
// session clock, so risk's step 8 health check and the dwell replay exactly.
```

### PublisherRegistry entry

*config*

```yaml
# Store-owned, versioned, point-in-time operator config in the store's admin log.
# Never shown to agents. Edits are forward-only and stamped registry_version; they do not
# change rules_version.
publisher_registry_entry:
  publisher_code: <vendor publisher id>   # Code
  group_id: <code>                 # outlets with one owner or newsroom share a group
  tier: 1 | 2 | 3 | excluded       # only tiers 1 and 2 are eligible
  hq_country: <alpha-3>
  affiliated_codes: [<actor code>] # actors this outlet is a party for. Its reports on an
                                   # event whose candidate sets name one of them, or name an
                                   # NSA or IGO code whose home_country is one, are party
                                   # reports and count zero
  syndicates_from: [<publisher_code>]   # publishers whose stories this outlet republishes;
                                        # its copies collapse into their groups
  valid_from: <Ts>
# An unknown publisher is tier 3. Press-release wires, social media and blogs are excluded.
```

### EventRulesConfig

*config*

```yaml
events_rules:                     # example values, not recommendations
  # rules_version = hash(fold code, taxonomy map, this block); a live change is a journaled
  # config.change and re-folds open events
  min_groups: 3                   # asserting counted groups to confirm; also needed by every
                                  # kept value and severity level, from the groups naming it
  min_tier1_groups: 1             # same scope as min_groups
  min_hq_countries: 2             # same scope as min_groups
  confirm_dwell_s: 600            # session clock; SourceHealth(events) ok throughout, from
                                  # source.health rows, else the dwell restarts after recovery
  identity_window_h: 36           # |occurred_at - event_time| to join an event; day
                                  # precision: 1 day more; nearest event wins, exact tie: none
  event_close_after_h: 72         # after the last eligible report; time-derived, writes no row
  retract_min_groups: 2           # counted groups whose position is denied or withdrawn
  revision_confirmation_steps: [2, 3, 5, 8, 13]
  eligible_tiers: [1, 2]
  eligible_modality: [asserted, denied]
    # a position: asserted counts toward confirmations, denied toward denials; threatened
    # and hypothetical count for nothing
  eligible_sourcing: [own_reporting, cites_outlet, cites_official]
    # a publisher group's position counts toward one group: its own, the cited outlet's
    # (only if that outlet is tier 1 or 2) or the cited official's; unattributed counts zero
  max_counted_report_ids: 20
  confirmation_rate_alert: { baseline: measured_in_paper }   # alert only, never freezes
```

### Severity table

*config*

```yaml
# Part of rules_version. Computed by code from report inputs, never from a vendor or model
# score. casualty_band unknown counts as none.
severity:
  ladder:                         # a report's level = the highest rung it meets
    1: casualty_band none and no target_kinds (no casualties, no damage)
    2: casualty_band 1-9, or target_kinds has military or civilian
    3: casualty_band 10-99, or target_kinds has energy, shipping or government, or
       scope multi_site
    4: casualty_band 100+, or target_kinds has energy or shipping and
       disruption_ongoing yes (an asset out of service)
    5: only where by_type allows it
  by_type:
    strike:            { levels: 1-4 }
    ground_assault:    { levels: 1-5, level_5: an actor is a state and location_country is
                         another state (one state's ground assault into another's territory) }
    naval_attack:      { levels: 1-4 }
    shipping_attack:   { levels: 1-4 }
    ship_seizure:      { levels: 1-4 }
    blockade:          { levels: 1-5, level_5: a region with chokepoint true and
                         disruption_ongoing yes (a chokepoint closed) }
    terror_attack:     { levels: 1-4 }
    cyber_attack:      { levels: 1-4 }
    supply_outage:     { levels: 1-4 }
    natural_disaster:  { levels: 1-4 }
    coup, leader_removed, ceasefire, peace_agreement, sanctions_imposed, sanctions_lifted,
    export_restriction, tariff_imposed: { severity: absent }   # a severity leaf is false
  group_level: from an asserting group's latest eligible asserting report
  event_severity: the highest level whose supporting groups (level >= it) alone meet
                  min_groups, min_tier1_groups and min_hq_countries
```

### Vendor taxonomy map

*config*

```yaml
# One map per vendor, versioned as taxonomy_version and part of rules_version.
# Matching is on vendor codes and ids only, never on text or display names.
taxonomy_map:
  vendor: <vendor id>
  taxonomy_version: <code>
  categories:
    - vendor_category: <vendor code>    # exact match
      requires: { <vendor field>: [<values>] }   # optional structured filter, e.g. a sub-category
      event_type: strike                # one of the 18 types
  ignored_categories: [<vendor code>]   # out of scope: dropped without alert, metered apart
  modality_field: <vendor field>
  modality_map: { asserted: asserted, denied: denied, speculative: hypothetical,
                  threat: threatened }
  sourcing_map: { <vendor value>: own_reporting | cites_outlet | cites_official | unattributed }
  entity_map_ref: <crosswalk version>   # vendor entity id -> ActorCode; unknown ids are dropped
  region_map_ref: <crosswalk version>   # vendor place id -> Alpha3 and RegionCode
  publisher_map_ref: <crosswalk version>   # vendor source id -> publisher_code
  unknown: quarantine                   # a category in neither list is a schema reject: the
                                        # raw record is kept for remapping and counts toward
                                        # schema_reject_alert_pct; above it SourceHealth(events)
                                        # is stale; requeued rows get the requeue time as known_at
```

### EventsAdapterConfig

*config*

```yaml
events_adapter:                   # example defaults, configurable
  vendor: <candidate; verify>
  mode: stream | poll
  poll_interval_s: 30             # poll mode only
  cursor: last_vendor_seq | last_record_id
  require_per_source_provenance: true   # without it, events reach reported, never confirmed
  licence:                        # verify at procurement. Before paper every boolean except
                                  # store_full_text must be true, and retention_days must
                                  # cover pinned evidence
    automated_trading: false
    store_for_replay: false
    retention_days: 0
    derived_rows_survive_termination: false
    send_structured_to_llm_provider: false   # gate (g); the store's llm_allowed covers only text
    store_full_text: false        # optional; only for text_hash; text never enters a payload
  backfill: { archive: point_in_time_only, pit_quality: estimated }
  taxonomy_map_ref: <version>
  publisher_registry_ref: <version>
  rules: events_rules            # EventRulesConfig
```

### Event condition: subscribe example

*tool*

```ts
// The model's subscribe call, sent to ushko by the agents harness. It needs etf in
// allowed_asset_classes and the oil ETF in both AgentConfig.universe and allowed_instruments.
// The thesis is the agent's belief (a strike on a Gulf oil route would lift oil). The
// condition is a broad structured watch on the route, not the event the agent expects.
subscribe({
  new_thesis: { instrument_id: <oil ETF> },
  condition: { type: observation_kind, kinds: [event.state], where: [
    { path: event_type, op: in, value: [strike, naval_attack, shipping_attack,
                                        ship_seizure, blockade] },
    { path: regions, op: contains, value: HORMUZ },
    { path: status, op: "=", value: confirmed } ] },
  fire_policy: every,
  cooldown_s: 300,                   // the harness's min_cooldown_s for fire_policy every
  expires_at: <now + 30 d>,          // subscription_max_ttl_d
  deadline_at: <before expires_at>,
  message, why })
// Ushko checks: kinds exactly [event.state]; no instrument_id on the leaf; event_type named
// with = or in; on an instrument thesis status = confirmed and an actor, target, location
// or region constraint (else invalid_condition, detail event_leaf_floor); HORMUZ exists
// in event.code as of now (else unknown_code). Events whose latest revision already
// satisfies the leaf are listed in the reply as already_matched and never pulse it. The leaf
// pulses at most once per (subscription_id, event_id), spent on its first pulse, so with
// fire_policy every it fires at most once per distinct confirmed event on the route and
// stays active. Ushko only matches codes: the agent decides on each wake, and most
// wakes end with no intent. An entry also needs the venue in entry_sessions: if the
// event confirms while it is closed, an agent that wants to enter subscribes a time
// trigger at the open.
```

## Failure modes

| What breaks | How we notice | What happens |
|---|---|---|
| The event feed is down or stale. | `SourceHealth(events)` from `last_liveness_at` passes `stale_after_s` (600) or `down_after_s` (3600); the store writes a `source.health` row at the change. | No reports arrive, so no revision is written, no event leaf pulses and nothing fires. A running dwell cannot complete and restarts after recovery. Risk rejects opens and adds with an event set (`EVENT_UNCONFIRMED`); reduce and close are unaffected. Packs show `source_health`. It never trips the kill switch. |
| A reconnect delivers a backlog of old reports. | A burst of reports after a liveness gap, with `vendor_published_at` well before receipt. | Rows keep their true `known_at` and are never backdated. `first_reported_at` shows the event's age in the pack. The harness's late-entry guard measures ushko's delay, not the event's age (open question). |
| Taxonomy drift: the vendor adds or renames a category. | Records whose category is neither mapped nor ignored; they count toward `schema_reject_alert_pct` over 5 minutes. | The raw records are quarantined for remapping, never coerced into a near type. Above the alert threshold `SourceHealth(events)` is stale, so event-referenced opens and adds stop (R4). The operator maps or ignores the category in a new taxonomy map, which is a new `rules_version` and a journaled `config.change`. Requeued records get the requeue time as `known_at`. |
| A registry gap: an actor, place or publisher we do not know. | The unresolved-entity and unknown-publisher rates on the ingest dashboard. | The entity is dropped from that report, which can still count toward the event but never toward any code. An unknown publisher is tier 3 and counts zero. No guessing: the operator adds codes forward-only, stamped `registry_version`. |
| A misread: the vendor reverses direction (YEM strikes IRN) or a report sits at an exact tie between two open events. | Events of the same type with swapped actor and target sets; the tie rate. | A reversed report forms a separate event, and a report at an exact tie counts toward none. Misreads fragment events; they never add weight, and a minority reading never reaches a matchable set (R3). |
| A decoy: an eligible report with a nearby time and overlapping codes opens a second event beside a real one. | Two open events of one type with overlapping codes inside `identity_window_h`; the tie and split rates. | Each later report attaches to the nearest event, so the decoy cannot starve the real one, and only an exact tie counts toward none. The worst case is a split. |
| A split: one real event is recorded under two `event_id`s. | Two events of one type with the same actor and target codes inside `identity_window_h`, on the dashboard. | Each gets its own per-event cap, its own `fire_policy` every wake and its own adds, so exposure to the one event can reach twice `max_open_risk_per_event_pct`; `max_total_open_risk_pct` still caps the total. A cap per cluster is an open question. |
| The vendor is compromised, or its language processing is fooled for every client at once. | The confirmation rate against its paper baseline (alert only), a spike in disputes, and the party share. | This is the residual risk. Risk bounds it per event (`EVENT_EXPOSURE`, `EVENT_UNCONFIRMED`), the `event_status` wake tells the agent, and broker-held stops cap each position. The v2 second key is the fix. |
| The confirmation rate runs high, for example during an ongoing war. | Confirmations per hour against the baseline measured in paper. | Alert only. A freeze would trip on ordinary days of a real war, and the per-event cap already bounds each event. |
| A compromised tier-1 publisher asserts a false event. | One group asserting alone, not echoed by other groups; later denials. | It is one group. It cannot confirm without 2 more groups, a second headquarters country and the dwell. The operator can set it excluded, forward-only. |
| An official claim echoed by many outlets: several tier-1 and tier-2 outlets repeat one spokesman's statement. | `cites_official` sourcing with one `cited_official_code` across many publisher groups. | All those positions count toward the official's one group, and an official of an actor or target is a party and counts zero, so the claim alone cannot confirm. Own reporting by other groups, or officials of other states, must agree. |
| A coordinated low-tier campaign: many sites, social accounts and blogs repeat a story. | Volume from tier-3, excluded and unknown publishers, and the party share, on the dashboard. | Those reports are not eligible, so they never open or steer an event, no `event.state` row is written and nothing can match. The rows are kept for audit. |
| Syndication or echo: one wire story republished, or outlets citing one outlet. | A shared `vendor_cluster_id`, `syndicates_from` in the registry, `cites_outlet` sourcing, or a matching `text_hash` where text is licensed. | The copies collapse into one group. Collapsing only ever lowers the count. |
| Attribution changes while the event stays confirmed: an actor, target or severity level loses support. | A revision of a referenced event that no longer satisfies the where that fired it. | `event_status` wakes the agent urgently. Risk still requires only `confirmed`, so the agent decides whether the thesis still holds. |
| A working entry would fill after its event is disputed, and no run acts: the daily cost cap, a dead-letter wake or failed runs. | Every `mark_interval_s`, risk looks up the events of each thesis with a working entry and an event set. | Risk cancels the entry on the protect lane and journals it. Open positions keep their broker-held exits; nothing is closed. |
| An agent trades on an event it read on another wake (review, price or time) and neither has the event in its grant nor cites the row. | The journal's query log shows `event.state` rows read in a run whose intents carry no event set. | The per-event checks do not apply; only the general limits bound the thesis, such as `max_total_open_risk_pct`. Citing the row as evidence would add the checks. |
| A deepfake or staged story fools three independent groups, and the event confirms. | Later denials or withdrawals move it to `disputed` or `retracted`. | The rules cannot stop this case, so risk bounds it: `max_open_risk_per_event_pct` caps the event's usage, which stop-outs do not free, the urgent `event_status` wake lets each agent reduce or close, risk cancels entries still working, and broker-held stops bound the rest. `max_total_open_risk_pct` and `max_daily_loss_pct` still apply. |

## Build order

1. Procurement: check at least two vendors against gates (a) to (g) and get two quotes. Set the licence flags before any data is kept, then start recording live on day one.
2. Code lists and registries: `event.code` rows through the store's admin path, the publisher registry in the store's admin log, the taxonomy map with its ignore list, the ISO 3166-1 alpha-3 typed format, and a validator that refuses `event.report`, `event.code` and `source.health` in condition kinds.
3. The adapter: stored cursor, `normalize()` into `event.report` with schema validation, quarantine of unknown categories, unmapped and unresolved metering, and `SourceHealth(events)` on liveness with a `source.health` row at each change.
4. The aggregator: nearest-event identity, one position per publisher group, counted groups for outlets and officials, the party test on the event's sets, per-value thresholds, severity, the status lifecycle, the dwell timer on the session clock, same-transaction writes, rebuild on restart and re-fold at a rules change. Golden tests over recorded report sequences, plus property tests that no single group confirms, that one publisher group never adds two counted groups, that no text-derived field raises a count, and that the fold gives the same rows twice.
5. Wiring in ushko and risk: the where-path whitelist and event-leaf floor, the pulse dedupe and `already_matched`, same-op flattening, `RunGrant.event_refs`, event refs from cited evidence, `EVENT_UNCONFIRMED`, `EVENT_EXPOSURE` with risk from entry to stop and realized losses, the entry cancel on the mark timer, `event_set` on `account.bracket` rows and the `event_status` system subscription. Replay drills for a confirmed event and for a false event that confirms and is then disputed.
6. Backfill from the vendor archive into its own series with `pit_quality` estimated, offline recall measurement against GDELT and ACLED, and the paper baseline for the confirmation rate.
7. The v2 extractor, as a spec and an eval set only, built if no vendor passes gate (a) or the single-vendor risk is judged too large.

## Candidates to evaluate

- **RavenPack-class news analytics**: Event detection over licensed news. Verify every gate: per-source provenance (a), stable ids and versions (b), a point-in-time archive that is never re-scored (c), publisher coverage with tier-1 wires (d), a taxonomy that maps onto our 18 types (e), modality flags (f) and the licence terms (g). Also verify that sourcing and the quoted official are coded per record. Get a quote; write no figures until verified.
- **Dataminr**: Real-time event alerts. Verify how much of its early signal comes from social sources, which count zero under our rule, whether every alert carries per-source provenance, and its archive and licence terms against gates (a) to (g).
- **LSEG or Dow Jones machine-readable news**: Usable only as one group's source: a wire is one group however many stories it sends. Verify any structured event fields, whether archives keep original versions, and the licence for automated use.
- **GDELT**: Free and machine-coded. Offline recall measurement only, never a trigger. Verify its noise and duplicate rates and how its archive handles later updates.
- **ACLED**: Curated conflict event data. Offline recall measurement only. Verify its commercial terms and its update cadence.
- **Own extractor (v2)**: A sandboxed model with no tools that outputs only `EventReportPayload`, as a second key. Verify the news licence for sending text to a model provider, the model provider's data terms, the cost per report, and its accuracy on an eval set before building.

## Open questions

- Which vendor, at what cost? Get two quotes and verify every capability listed under candidates before writing any figure.
- Agent subscriptions last at most `subscription_max_ttl_d` (30), so each thesis that keeps an event watch for months needs a renewal run every month. Should event subscriptions get longer lifetimes?
- `max_subscriptions_per_agent` (50) and `max_new_theses_per_run` (1) limit how many 'if X, then Y' theses one agent can hold. Should theses become data under a few agents?
- With `one_thesis_per_instrument`, a second agent that wants oil gets `THESIS_CONFLICT`. Should several theses share one instrument (netting)?
- 'Buy oil and gold' is two theses today, one per instrument, with no baskets. The per-event cap bounds their sum. Are baskets needed?
- `allow_short` false makes a 'sell' thesis exit-only. Is that the intended operator configuration for event theses?
- Event theses usually trade ETFs or futures: `etf` or `future` must be in `allowed_asset_classes`, and futures-roll handling is still open (see agents).
- Event theses on a few chosen ETFs may need a `static_list` `universe_rule` in replay, which fails `static_universe_allowed` false at the replay gate. Can a `listing_filter` express them, or should the gate treat event strategies differently?
- Most world events happen outside a venue's `entry_sessions`. A `once` subscription is then spent, and an agent that decides to enter must subscribe a time trigger at the open; its `event_refs` still apply within `event_ref_window_h`. Should ushko defer such wakes to the next entry session instead?
- A split records one real event under two `event_id`s, each with its own per-event cap. Should the cap apply per cluster (`event_type` plus actor and target codes within `identity_window_h`)?
- In an ongoing campaign, strikes within `identity_window_h` of an event's `event_time` join that event, so a `fire_policy` every subscription fires once for them. Should identity use a shorter window at hour precision?
- Rare event types may never reach 30 closed theses after the model's cutoff. How should promotion treat a strategy that trades only them?
- The harness's late-entry guard measures ushko's delay (`late_by_ms`), not the event's age. Should there be an event-age guard on `first_reported_at`?
- Should promotion accept event history whose `pit_quality` is estimated?
- When should the v2 second-key extractor be built: only if no vendor passes gate (a), or also to remove the single-vendor point of failure?
- `event_status` has one `cooldown_s` per subscription, and each thesis has one subscription covering all its refs. If a second referenced event is disputed inside the cooldown, the pulse is recorded `silent:cooldown` and the agent is not told; the mark-timer cancel and the stops are then the only bounds. Should the cooldown apply per (subscription, `event_id`), or should pulses coalesce per thesis?
- Refs inherited from a scan wake (`inherited_event_refs`) keep no where, so an attribution change on them, while the event stays confirmed, wakes no one. Copying the scan's where does not work, because scans may watch any status. Which leaves should the attribution check compare, and how should status leaves be treated?
- Risk's mark-timer check of working entries on events that are no longer confirmed has no defined request: `EvidenceLookupRequest` requires an `intent_id` and `observation_ids`. Should it take `event_ids` alone, or should the check be a separate call?
