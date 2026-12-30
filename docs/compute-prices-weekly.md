# Compute prices: the weekly review

The price book is `server/compute-prices.js`. OpenVibe.Exchange shows it at `/compute` and serves it as
`GET /api/compute/prices`. OpenVibe.Compare reads it from there.

**Next review due:** 2027-01-05

## How to review

1. Open each row's page below yourself and read the price, the unit and the terms there. Only the provider's own
   page or price feed counts. A search snippet, another site or memory does not.
2. If a page refuses programs, cannot be read, or gives a price in a unit you cannot convert for sure, change
   nothing in that row. It keeps its old price and its old `checked_at`. `/compute` then names it as older
   than 14 days.
3. If an offer is gone from the page, take its row out and say so in the PR and in this record. Never drop a
   row without a word. An offer the page now sells in another unit gets a new row with a new id, and the old id is
   retired the same way. Do not add new providers in a review.
4. Give each row you read the day you read it (`checked_at`). The review date (`expires_at`) is a week later.
   Then set the date above to that day.
5. Keep the row ids. OpenVibe.Run's settings name one row per provider by id (`price_id`), and OpenVibe.Compare's
   tests use some (`fly-iad-2x2`). Before you retire an id, look in both repositories and say what you found.
6. Run `ov test test/compute-prices.test.js` and the other `test/compute-prices*.test.js` files. The due test
   names, in its output, the rows past their review date.

Nothing fetches a provider by itself, and nothing buys at a price past its review date.

## 2026-12-29 review

Read with a plain HTTP fetch on 2026-12-29. Every page answered 200.

| Row | Old price | New price | Page read | Result |
| --- | --- | --- | --- | --- |
| `baseten-us-pdx-1-2x4`, `baseten-eu-lon-1-2x4` | $0.2154/h | $0.2154/h | <https://www.baseten.co/pricing> | Unchanged: CPU $0.0655/vCPU/hr, memory $0.0211/GiB/hr |
| `daytona-us-2x4`, `daytona-eu-2x4` | $0.1656/h (12-12) | Retired | <https://www.daytona.com/pricing> (the rows' source, <https://www.daytona.io/pricing>, now forwards here) | No longer sold: the page sells by the core. See below |
| `daytona-us-1core-2gb`, `daytona-eu-1core-2gb` | (new) | $0.1332/h | <https://www.daytona.com/pricing> | New: 1 core $0.1008/h + 2 × memory $0.0162/GiB/h |
| `daytona-4090-preemptible` | $0.57/h | $0.57/h | <https://www.daytona.com/pricing> | Unchanged. The source is now daytona.com |
| `daytona-4090-ondemand` | $0.99/h | $0.99/h | <https://www.daytona.com/pricing> | Unchanged. New term: Team plan or above |
| `e2b-provider-default-2x4` | $0.1656/h | $0.1656/h | <https://e2b.dev/pricing> | Unchanged: vCPU $0.000014/s, memory $0.0000045/GiB/s |
| `fly-iad-2x2`, `fly-ewr-2x2` | $13.39/720 h | $13.39/720 h | <https://docs.fly.io/about/pricing> | Unchanged: shared-cpu-2x with 2GB RAM, $13.39/month in iad and ewr |
| `tierhive-128mb` … `tierhive-8192mb` | $0.000136 … $0.008374/h | the same | <https://tierhive.com/api/pricing.php>, <https://tierhive.com/> | Unchanged. The feed's rates are the same |
| `runpod-4090-pod` | $0.89/h | $0.89/h | <https://www.runpod.io/pricing> | Unchanged. Now marked not interruptible |

Two rows were taken out: `daytona-us-2x4` and `daytona-eu-2x4`. Daytona no longer sells a 2 vCPU computer.
It sells cores. `daytona-us-1core-2gb` and `daytona-eu-1core-2gb` replace them. See below.

### Terms read on 2026-12-29

- **Baseten:** snapshots $0.20/GiB/month, sandbox volumes $0.16/GiB/month, images $0.045/GiB/month. No compute
  promotion. The page gives one rate, not one per region.
- **Daytona, computers:** the page now prices a *core*, not a vCPU. A core is $0.1008/hour on-demand (AMD Zen 3,
  Intel Ice Lake, AWS Graviton 4), memory is $0.0162/GiB/hour, and preemptible is 30% off cores and memory. The
  page says "One core is equivalent to 2 vCPUs where SMT is available and enabled, and 1 vCPU otherwise", and
  Graviton has no SMT. So a 2 vCPU sandbox costs one core or two, and we cannot know which. The book now shows
  what is sold: **1 core, 2 GB** (2 GiB a core is the page's own default), $0.1008 + 2 × $0.0162 = $0.1332/hour.
  The row's note shows that sum and says "a core is 1 or 2 vCPUs, the provider does not say which". Each row has
  `cores: 1` and `cpu: null` (no vCPU count). `/compute` puts the core rows after the vCPU rows and never calls
  one the cheapest beside them. The page's ephemeral disk is $0, so the rows carry no disk size.
- **Daytona, ids:** `daytona-us-2x4` and `daytona-eu-2x4` are retired. Read on main on 12-29 (read only): no code
  in OpenVibe.Run or OpenVibe.Compare pins either id. OpenVibe.Run's test
  `test/compute-sandbox-quote-only.test.js` uses `daytona-eu-2x4` as its own sample row. Its settings field
  `price_id` (`server/compute/settings.js`) may name a row on the host, and that cannot be seen from here. Both
  rows had been past their review date since 12-19, so Run already quoted nothing from them (`expires_at > now`).
  Run's Daytona adapter also needs `cpu >= 1`, so it will not rent the new rows at a guessed vCPU count until it
  reads `cores`. OpenVibe.Compare reads every row. It shows a core row without a vCPU count, and it ranks its
  cheapest computer by price alone (Fly.io is cheaper today).
- **Daytona, GPUs:** RTX 4090 is $0.57/hour preemptible ("it may be reclaimed") and $0.99/hour on-demand. Starter
  ($0 + compute) has no non-preemptible GPUs. Team ($250/month + compute) and Enterprise have them, so the
  on-demand row says "Team plan or above". The page says "Free credits do not apply to GPU sandboxes" (as found
  on 12-28 in #526). The free credits are now "$100 free credits for adding a card + $100 for verifying your
  email (personal organizations)". Billing is per second.
- **E2B:** Hobby is free with a one-time $100 usage credit, sessions up to 1 hour, 10 concurrent sandboxes, up to
  8 vCPUs and 8 GiB per sandbox. Pro is $150/month plus usage, with sessions up to 24 hours. Some accounts are
  asked for a one-time $5 card payment, which is added as credit.
- **Fly.io:** these prices are for iad and ewr, "our lowest-priced regions". They assume 30 days of runtime and
  are billed by the second while running. performance-1x with 2GB is $33.00/month. That is another offer, so
  the shared-cpu-2x rows stay. #526 had swapped them for performance-1x, which would also have broken
  OpenVibe.Run's `fly-iad-2x2` pin.
- **TierHive:** the feed's rates are in tokens: RAM 0.0000009/MB/hour, fast disk 0.00002/GB/hour, DHCP
  0.000001/hour, and the lowest CPU, IOPS and network tiers cost 0. Its page says "1 Token = $1 USD" and "A $3
  minimum top up is required after registration" (as found on 12-28 in #526). So the conversion is certain and
  the rows stay in dollars. The feed's sign-up bonus is 0.01 tokens, so the page now says a $3 top-up comes
  first, not "free tokens on sign-up". The page says "Up to 8GB RAM per VPS (not all locations support 8GB)".
  The feed's `max_ram_mb` shows 10 locations up to 8 GB, 9 up to 4 GB and Tokyo at 1 GB, so each row says how
  many locations sell its size: 20, 19, 19 and 10.
- **RunPod:** RTX 4090 pod is $0.89/hour. Its RTX 4090 page
  (<https://www.runpod.io/gpu-models/rtx-4090>) says this is Secure Cloud. The pricing page says "Does Runpod
  offer spot or preemptible instances? No", so the row is marked not interruptible. The page no longer shows a
  Community Cloud RTX 4090 price.

## Earlier

- 2026-12-19 (#526, not merged): its reading of Baseten, Daytona, E2B and RunPod matched the 12-12 book. It
  dropped TierHive because the token/USD conversion was not verified. Its follow-up on 2026-12-28 found the
  conversion on TierHive's own page, and that is confirmed again above. #526 is replaced by the 12-29 review.
- 2026-12-12 (#446): every row read on its page.
