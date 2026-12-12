# Filings and news

**Outside system** · Regulatory filings and news, as parsed headers plus fenced untrusted text.

The filings source brings in regulatory filings (SEC EDGAR for US equities) and licensed news. Each filing becomes two observations: a header parsed by deterministic code (trust structured) that conditions can match, and the document text (trust `untrusted_text`) that reaches agents only as fenced excerpts. This is the main path for prompt injection into the harness, so ingest never uses an LLM and never copies free text into a field that code acts on. Crypto and FX have no issuer filings, so for them this node carries only news and official venue or issuer announcements, all as untrusted text.

[← System design overview](../architecture.md)

## Responsibilities

- Poll EDGAR's latest-filings feed for the configured form types, paging back until the stored cursor (last accession seen) is reached, because the feed shows a bounded window and a burst between polls can scroll past it. Stay below the SEC's published request rate and send a declared User-Agent.
- Parse each filing's header and index deterministically: accession, form, subject company (issuer) CIK, filer CIKs and roles, acceptance datetime, filing date, period of report, 8-K item numbers and amendment links. A receipt time earlier than the acceptance time is treated as clock skew.
- Map to instruments by the issuer CIK, never by a filing agent's or reporting owner's CIK, which matters for Form 4 and beneficial ownership filings. Use verified mappings only, fan out once per instrument for multi-class issuers, and leave `instrument_id` empty rather than guess.
- Emit a filing.&lt;form&gt; header observation with trust structured and no free text, and a `filing.document` observation with trust `untrusted_text` for each document whose text is extracted, linked by accession.
- Extract and sanitize document text: strip scripts, styles, comments and hidden elements, remove zero-width and bidirectional control characters, and normalize Unicode. Store it by content hash as `text_ref`, and keep the raw bytes for audit.
- Ingest news from a licensed vendor as observations of kind news with trust `untrusted_text`, headline and body in `text_ref`, syndicated copies clustered, and the vendor's licence flags attached.
- Reconcile against the EDGAR daily index every evening and every morning, and ingest anything missed with `known_at` set to when we actually got it (assigned by the store's sequencer at insert).
- Backfill history for replay with `known_at` = `accepted_at` + `backfill_known_at_lag_s`, including filers that later delisted.
- normalize() maps vendor and EDGAR values into the store's declared payload string types: enums, codes (^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$) or typed formats such as 10-digit CIKs and https URLs on www.sec.gov. A value that does not fit is a schema reject, which the store quarantines; publisher names and other prose go to `text_ref`.

## Inputs

| From | What |
|---|---|
| SEC EDGAR (outside the harness) | Latest-filings feed, filing indexes and documents, daily index files, and the company ticker-to-CIK mapping. |
| news vendor (outside the harness) | Stories with vendor ids, published and updated timestamps, ticker tags and body text, by stream or by poll. |
| [Point-in-time data store](store.md) | The Instrument master for CIK and ticker mapping, read inside the store's ingest layer. |

## Outputs

| To | What |
|---|---|
| [Point-in-time data store](store.md) (filings-store) | Header observations of kinds `filing.8k`, `filing.10q`, `filing.10k`, `filing.form4` and `filing.other`, with trust structured. |
| [Point-in-time data store](store.md) (filings-store) | Observations of kinds `filing.document` and news, with trust `untrusted_text` and `text_ref` pointing to sanitized text; raw bytes stored by `content_hash`. |
| [Point-in-time data store](store.md) (filings-store) | Poller liveness and cursor position, from which the store derives `SourceHealth` for filings. |

## Carried over from Ushko

- Poll with a stored baseline: remember the last accession seen on each feed and resume from it after downtime, as Ushko does for Jenkins and Gerrit.
- Leave burst handling downstream: the adapter records every item, and ushko's coalescing turns a burst into one wake.

## Design decisions

1. No LLM at ingest. Every structured field comes from deterministic parsers.

   *Why:* A tag produced by an LLM reading untrusted text would let that text steer conditions and wakes.

2. Split each filing into a structured header observation and an untrusted document observation, instead of one observation.

   *Why:* trust is one field per Observation, and `ContextPack.recent_observations` carries structured rows only. One untrusted observation would hide the header from packs; one structured observation would mislabel the text.

3. Header fields are EDGAR system fields or filer-declared codes from a fixed list (form, items). No free text, headline or company-supplied description goes into any payload.

   *Why:* Conditions can only match payload fields. Item numbers are what the filer declares, not verified facts, so a condition on item 2.02 means the filer claims results were reported.

4. `event_time` is EDGAR's acceptance datetime (Eastern time converted to UTC). The business event date (`period_of_report`) is a payload field.

   *Why:* The filing is the event we can observe, and an 8-K's event date can be days before anyone could know it.

5. Live: `known_at` is our receipt time (assigned by the store's sequencer at insert). Backfill: `known_at` = `accepted_at` + `backfill_known_at_lag_s`, not the acceptance time alone. The vendor's `published_at` is stored but never used as `known_at`.

   *Why:* Public dissemination follows acceptance, and vendor timestamps are self-reported. News stories are often edited after they first appear.

6. An amendment (8-K/A, 10-K/A) is a new observation linked by `amends_accession`, not a revision of the original.

   *Why:* The original stayed public and is what the market knew. Revisions are kept for corrections to the same record, such as a parser re-run or a vendor edit.

7. A news vendor ticker tag sets `instrument_id` only when it resolves to exactly one instrument in the Instrument master as of the story's receipt. The tag's accuracy remains the vendor's, recorded as `tag_resolution`.

   *Why:* We cannot verify from untrusted text that a story is about a company, but we can refuse ambiguous symbol resolution.

8. Each news vendor's licence is recorded as flags (`store_full_text`, `llm_allowed`, `display_allowed`, `retention_days`). The store enforces the licence flags: it keeps no text when `store_full_text` is false and refuses `read_text` and pack excerpts when `llm_allowed` is false.

   *Why:* News licences often restrict storage, display and sending text to third-party AI services. EDGAR is public, but the SEC's fair-access rules still apply.

9. Stale filings or news never trip the kill switch; the contract's `stale_feed` trigger is about the prices risk checks through `PriceCheck`. Filings staleness shows in the context pack's `source_health`.

   *Why:* Silence is normal for these sources. The contract measures the `stale_feed` kill-switch trigger on `SourceHealth(market)` only (`stale_feed_halt_s`, `stale_feed_flatten_s`), so filings staleness shows only in the context pack's `source_health`.

## Interfaces

### FilingHeaderPayload

*record*

```ts
// Observation.payload for filing.<form>; trust = structured. No free text here.
// Code = ^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$; Cik = 10-digit code ^[0-9]{10}$
{
  accession: Code; form: Code
  issuer_cik: Cik                      // subject company; used for instrument mapping
  filers: { cik: Cik; role: issuer|reporting_owner|filer_agent|filed_by }[]
  accepted_at: Ts                      // EDGAR acceptance datetime, ET -> UTC; = event_time
  filing_date: date                    // can be the next business day for late submissions
  period_of_report?: date              // 8-K: date of the earliest event reported
  items?: Code[]  // 8-K item numbers as declared, each ^[0-9]{1,2}\.[0-9]{2}$, e.g. ["2.02", "9.01"]
  is_amendment: boolean; amends_accession?: Code
  primary_doc_url: HttpsUrl            // https URL on www.sec.gov only
  document_count: number; has_xbrl: boolean
  late_detected: boolean               // found by the daily-index reconcile
  parser_version: Code
}
// dedupe key: (accession, instrument_id); multi-class issuers fan out per instrument
```

### FilingDocumentPayload

*record*

```ts
// Observation.payload for kind "filing.document"; trust = untrusted_text
// Code = ^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$
{
  accession: Code                      // joins to the header observation
  document_role: primary|exhibit; exhibit_no?: Code     // e.g. "99.1"
  mime: Code; size_bytes: number
  text_status: ok|too_large|parse_failed
  hidden_text_detected: boolean
  sanitizer_version: Code
}
// text_ref -> sanitized text; raw bytes kept by content_hash for audit
```

### NewsPayload

*record*

```ts
// Observation.payload for kind "news"; trust = untrusted_text. Headline, body and publisher
// display name live in text_ref.
// Code = ^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$
{
  vendor_story_id: Code; vendor_version?: Code
  vendor_published_at?: Ts; vendor_updated_at?: Ts   // stored, never used as known_at
  publisher_code: Code; channels?: Code[]            // vendor publisher and category codes
  tickers_vendor: Code[]                             // vendor tags, unverified
  tag_resolution: unique|ambiguous|unresolved
  cluster_id: Code; is_first_in_cluster: boolean     // syndication dedupe
  llm_allowed: boolean  // licence gate; store refuses read_text and pack excerpts when false
  withdrawn: boolean                                 // set by a revision, never a delete
  text_status: ok|too_large|parse_failed
}
// one observation per uniquely resolved instrument; otherwise instrument_id empty
```

### FilingsAdapterConfig

*config*

```yaml
filings_adapter:                     # example defaults, configurable
  edgar_user_agent: "<org name> <contact email>"   # required by the SEC; verify format
  edgar_max_requests_per_s: <below the SEC published limit; verify>
  latest_poll_interval_s: 30         # during EDGAR operating hours
  latest_max_pages: 10               # page back until the cursor is reached
  forms: ["8-K", "8-K/A", "10-Q", "10-Q/A", "10-K", "10-K/A", "4", "6-K", "20-F"]
  extract_documents: [primary, "EX-99.*"]
  reconcile_at: ["22:30 America/New_York", "07:00 America/New_York"]
  max_document_bytes: 20000000
  news_vendor: <candidate>
  news_licence: { store_full_text: false, llm_allowed: false, display_allowed: false, retention_days: 0 }
  news_dedupe_window_h: 24
  sanitizer: { strip_hidden: true, unicode: NFKC, drop_zero_width: true, drop_bidi_controls: true }
```

## Failure modes

| What breaks | How we notice | What happens |
|---|---|---|
| A filing is missed because the poller was down or the feed scrolled past it. | The page-back does not reach the stored cursor within `latest_max_pages`, or the daily-index reconcile finds accessions that are not in the store. | Ingest them with `known_at` = now (assigned by the store's sequencer at insert) and `late_detected` = true. Never backdate `known_at` to the acceptance time. |
| The SEC throttles or blocks our requests. | EDGAR returns 403 or 429 errors, or the cursor stops advancing during EDGAR operating hours. | Back off, check the User-Agent and request rate, and alert the operator. `SourceHealth` for filings goes stale and shows in context packs; trading does not halt. |
| Filing or news text contains a prompt injection, which may be hidden in the HTML. | The sanitizer flags hidden text. Instruction-like patterns are counted as a metric only, because a pattern list is not a defence. | The text still reaches agents only as fenced, labelled untrusted excerpts. No structured field is derived from it, and risk remains the final defence. |
| A filing or story is mapped to the wrong instrument (filer agent or insider CIK, shared CIK across share classes, vendor tag errors, symbol reuse). | A CIK whose role is not issuer, a CIK that maps to several instruments, or a vendor tag that does not resolve uniquely as of receipt. | Map filings by `issuer_cik` only and fan out over every class of a multi-class issuer. Unresolved tags stay in `tickers_vendor` with `instrument_id` empty. |
| A syndication burst repeats the same story many times. | The copies share a `cluster_id` within `news_dedupe_window_h`. | Store every copy and mark the first, so a condition can match where `is_first_in_cluster` = true. Ushko's coalescing absorbs the rest. |
| A document is very large or malformed (big exhibits, broken HTML). | Its size is above `max_document_bytes`, or the extractor fails. | Still emit the header observation so filing-kind conditions fire. The document observation records `text_status` and keeps the raw bytes. |
| The news vendor rewrites history with edits, backdated timestamps or deletions. | The same `vendor_story_id` comes back with a new `content_hash`, or a story is missing on refetch. | An edit becomes a revision with `known_at` = our receipt (assigned by the store's sequencer at insert). A deletion becomes a revision with withdrawn = true and is never physically deleted. |

## Build order

1. EDGAR latest-filings poller with a stored cursor, page-back, declared User-Agent, request throttle and accession dedupe.
2. Deterministic header and index parser, plus issuer-CIK-to-instrument mapping with fan-out per share class.
3. Document extraction and sanitization into `filing.document` observations, with hidden-text detection and size caps.
4. Daily-index reconcile, and historical backfill with `known_at` = `accepted_at` + `backfill_known_at_lag_s`.
5. News vendor adapter with syndication clustering, tag resolution and licence flags, added only after the licence has been checked.

## Candidates to evaluate

- **SEC EDGAR (official, free)**: Verify the current fair-access request limit, User-Agent rules, how long after acceptance a filing appears in the latest-filings feed and how many entries it shows, and the daily index formats.
- **EDGAR Public Dissemination Service (PDS)**: The SEC's subscription push feed. Verify its access terms and its latency compared with polling.
- **sec-api.io**: Third-party EDGAR stream and parsers. Verify its delay compared with EDGAR, which timestamp it reports, and its redistribution terms.
- **Benzinga news API**: Verify created versus updated timestamps, ticker tagging accuracy, whether original story versions are kept, and whether text may be sent to an LLM provider.
- **Press release wires (Business Wire, PR Newswire, GlobeNewswire)**: The primary source of company press releases. Verify machine-readable feed access and licence terms.
- **Dow Jones Newswires or LSEG machine-readable news**: Enterprise news with structured metadata. Verify the licence for automated and LLM use and whether archives are point-in-time.

## Open questions

- Is licensed news in scope for v1, or only EDGAR, which is free and has clean terms?
- Do the news licence and the LLM provider's data terms together allow article text in model context?
- Should social media be ingested at all, given the injection risk and the licensing?
- Backfilled news may be the edited version of a story. Is it acceptable that replay over news is optimistic, or do we need a vendor that keeps original versions?
- Which form types and exhibits belong in the v1 set?
