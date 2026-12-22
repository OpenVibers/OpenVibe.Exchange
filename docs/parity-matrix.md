# Feature parity matrix (R6, item 114)

What each surface claims, where the evidence lives, and what is deliberately not claimed. Built 2026-12-19 from each repo's main; the Exchange rows are enforced by `test/search-parity.test.js`, the others cite the owning repo's suites (paths on their main). The category/depth lists are duplicated constants deep-equal asserted in that test (offline snapshot); CI's `ai-search-lists` job (`scripts/check-ai-search-lists.js`) reads AI main's `CATEGORIES`/`DEPTHS` source on every push and pull request and fails when the snapshot drifts.

## Exchange search ↔ AI search v2

Exchange's search page is a form over AI's search v2 (`POST /v1/search`). Parity means: every field the form offers means the same thing on the wire, and everything out of contract is clamped at this boundary, never sent on.

| Capability | Exchange surface | AI contract side | Evidence |
|---|---|---|---|
| Categories (11) | `CATEGORIES` in `server/http/search.js` | `CATEGORY_NAMES` in AI `server/search/extras.js` | `test/search-parity.test.js` deep-equal; CI `ai-search-lists` against AI main |
| Depths (4) | `DEPTHS` | AI `server/search/depth-stats.js` `DEPTHS` | parity test deep-equal; CI `ai-search-lists` against AI main |
| Depth result limits | deep 15, else 10 | AI search v2 `limit` | parity test |
| Steps (rewrites/second_round/pages) | Form names → request names, offered values only; the step is `second_round`, distinct from Compare's `second` engine | AI `steps` | parity test (`stepsOf`, the serialized form through `POST /search`) |
| Time limits | 5/15/30 s offered → `max_time_ms` | AI `max_time_ms` | parity test |
| Site include/exclude | Hostname-shaped, scheme/path/www stripped, cap 20 | AI `include_domains`/`exclude_domains` | parity test |
| Date range | Real calendar `YYYY-MM-DD` (2026-02-30 refused, the valid end kept); an inverted range drops both ends | AI `from`/`to` | parity test |
| Engine pick / compare mode | Single auto-or-named; a pick must serve the kind and be available or bring-your-own-key (the person's own key runs it), else it is refused with a notice and nothing runs in its place; AI's engine list unreadable: named picks are refused with a notice, Auto still runs; compare dedupes, cap 3, defaults only when nothing was picked | AI engine registry (38 adapters: `server/search/adapters/` in AI) | parity test on `selectedEngines` + `runSearch` payloads |
| Similar-to page | Bare host gains `https://`; non-web refused | AI `similar_to` | parity test (`pageOf`) |
| Decisions (yes/no questions) | One per line, cap 10 | AI `decisions` | parity test |
| Answer / free-only flags | Only when asked; `free_only` (web only) rides every compare call as `engines: [engine]`, and stays in the Compare form; with pictures or icons nothing runs and the page says why | AI `output: 'answer'`, `free_only` (v2: reads `engines`, web only) | parity test incl. `runSearch` payload capture and a resubmitted Compare form |
| Signed-out boundary | Form shown with words kept; POST `/search` redirects to sign-in and POST `/search/stream` refuses 401 — both before any engine call | — | parity test (route-level, engine-call counter) |

Not claimed: that every AI adapter (38 search/image engines) is reachable from this page — engine availability is AI's registry at request time (`selectedEngines` only ever picks from what AI lists for the kind: available, or own-key), and pricing/credits are AI-side.

## Chat multi-model shell vs plan (#323/#802)

| Capability | Evidence on Chat main |
|---|---|
| Multi-model rooms/members/tools shell | `test/room-ai-models.test.js`, `test/room-ai-members.test.js`, `test/room-ai-tools.test.js` |

Not claimed here: live behaviour against a running Chat (this repo cannot boot Chat); the rows above are the owning repo's suites by path.

## Compare /compute vs Exchange prices

| Capability | Evidence |
|---|---|
| Compute prices presentation priced from Exchange's own published tariffs (`GET /api/compute/prices`, served by this repo; Compare reads it once and normalises — "read once from OpenVibe.Exchange, never copied", Compare `server/compute.js`) | `test/compute.test.js` on Compare main |

Not claimed here: Run broker pools, rentals or settlement — /compute prices from Exchange's price book, not from Run broker pools. Run-side behaviour is OpenVibe.Run's own suites (`test/compute-scale.test.js`, `test/compute-offers.test.js` on Run main); a previously cited `compute-intended-provider.test.js` does not exist on Run main and is withdrawn.

## Reading this matrix

A row is verified only where its evidence column points at a test that runs it. Anything absent above is not parity — it is unclaimed, in that order.
