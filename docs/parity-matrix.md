# Feature parity matrix (R6, item 114)

What each surface claims, where the evidence lives, and what is deliberately not claimed. Built 2026-12-19 from each repo's main; the Exchange rows are enforced by `test/search-parity.test.js`, the others cite the owning repo's suites (paths on their main).

## Exchange search ↔ AI search v2

Exchange's search page is a form over AI's search v2 (`POST /v1/search`). Parity means: every field the form offers means the same thing on the wire, and everything out of contract is clamped at this boundary, never sent on.

| Capability | Exchange surface | AI contract side | Evidence |
|---|---|---|---|
| Categories (11) | `CATEGORIES` in `server/http/search.js` | `CATEGORY_NAMES` in AI `server/search/extras.js` | `test/search-parity.test.js` deep-equal |
| Depths (4) | `DEPTHS` | AI `server/search/depth-stats.js` `DEPTHS` | parity test deep-equal |
| Depth result limits | deep 15, else 10 | AI search v2 `limit` | parity test |
| Steps (rewrites/second/pages) | Form names → request names, offered values only | AI `steps` | parity test (`stepsOf`) |
| Time limits | 5/15/30 s offered → `max_time_ms` | AI `max_time_ms` | parity test |
| Site include/exclude | Hostname-shaped, scheme/path/www stripped, cap 20 | AI `include_domains`/`exclude_domains` | parity test |
| Date range | Real `YYYY-MM-DD`; `to` before `from` dropped | AI `from`/`to` | parity test |
| Engine pick / compare mode | Single auto-or-named; compare dedupes, serving-only, cap 3 | AI engine registry (35 adapters: `server/search/adapters/` in AI) | parity test on `selectedEngines` |
| Similar-to page | Bare host gains `https://`; non-web refused | AI `similar_to` | parity test (`pageOf`) |
| Decisions (yes/no questions) | One per line, cap 10 | AI `decisions` | parity test |
| Answer / free-only flags | Only when asked | AI `output: 'answer'`, `free_only` | parity test |
| Signed-out boundary | Form shown with words kept; no paid search starts signed-out | — | `server/http/search.js` (GET/POST split); covered by `test/search-lists-page.test.js` family |

Not claimed: that every AI adapter (35 search/image engines) is reachable from this page — engine availability is AI's registry at request time (`selectedEngines` only ever picks from what AI serves for the kind), and pricing/credits are AI-side.

## Chat multi-model shell vs plan (#323/#802)

| Capability | Evidence on Chat main |
|---|---|
| Multi-model rooms/members/tools shell | `test/room-ai-models.test.js`, `test/room-ai-members.test.js`, `test/room-ai-tools.test.js` |

Not claimed here: live behaviour against a running Chat (this repo cannot boot Chat); the rows above are the owning repo's suites by path.

## Compare /compute vs Run compute

| Capability | Evidence on Compare main |
|---|---|
| Compute offers/pools presentation from Run's broker | `test/compute.test.js` |

Not claimed here: Run-side broker behaviour (pools, rentals, settlement) — that is OpenVibe.Run's suites (`compute.test.js`, `compute-scale.test.js`, and item 108's `compute-intended-provider.test.js` there).

## Reading this matrix

A row is verified only where its evidence column points at a test that runs it. Anything absent above is not parity — it is unclaimed, in that order.
