# Weekly compute price and terms review

**Cadence:** every Friday. Review the provider pages below, update `server/compute-prices.js`, and set `checked_at` to the review date and `expires_at` to seven days later. The next review is due **2026-12-26**. An expired row must be treated as stale; do not use it for a purchase or comparison until reread.

**Scope:** public provider tariffs and the terms that change the meaning of a price (billing interval, interruption, storage, free credits, plan limits, region, and top-up currency). Read the provider's public source directly. Keep a source URL and checked date with every published row. If a number or term cannot be verified, omit the row or mark it unavailable; never infer USD from a provider token.

**Production check (2026-12-19):** `https://openvibe.exchange/status` returned HTTP 200. The `ovhost` CLI was unavailable in the audit environment, so no host-level service, database, or secret-bearing configuration was read. This is a read-only public health check, not a claim that the deployed tariff data matches this branch.

## 2026-12-19 review

| Provider | Source | Verified public rate and material terms |
| --- | --- | --- |
| Baseten | <https://www.baseten.co/pricing> | Sandbox CPU $0.0655/vCPU-hour; RAM $0.0211/GiB-hour; snapshots $0.20/GiB-month; sandbox volumes $0.16/GiB-month; images $0.045/GiB-month. No compute promotion shown. |
| Daytona | <https://www.daytona.io/pricing> | CPU $0.0504/vCPU-hour; RAM $0.0162/GiB-hour; storage $0.000108/GiB-hour after 5 GiB free; Windows adds $0.0858/vCPU-hour; RTX 4090 preemptible $0.57/hour and on-demand $0.99/hour; billing per second; $200 free compute is advertised, but account expiry is unspecified. |
| E2B | <https://e2b.dev/pricing> | CPU $0.000014/vCPU-second; RAM $0.0000045/GiB-second. Hobby has a one-time $100 usage credit, one-hour sessions and 10 concurrent sandboxes. Pro is $150/month plus usage, sessions up to 24 hours and 100 included concurrency. |
| Fly | <https://fly.io/pricing> | `performance-1x`, 1 dedicated CPU and 2 GB RAM, $0.0458/hour. Metered by the second while running; storage/egress are separate; prices vary by region. No region-specific price was established in this pass, so the row uses provider-default region. |
| Runpod | <https://www.runpod.io/gpu-models/rtx-4090> | RTX 4090 Secure Cloud $0.89/GPU-hour. Community Cloud advertises a lower rate, but stop/interrupt terms were not verified, so it remains excluded. |
| TierHive | <https://tierhive.com/api/pricing.php> | Public feed expresses rates in platform tokens and returns resource tiers and 20 locations. It does not establish a USD/token conversion or the current minimum top-up in the feed; exclude from USD comparisons pending owner verification. |

### Supplementary public terms check (2026-12-28)

- [TierHive's public pricing page](https://tierhive.com/) identifies one token as one US dollar and states a $3 minimum top-up. The 2026-12-19 feed observation above remains a historical observation; the newer terms check does not refresh the feed's dated rates.
- [Daytona's public billing documentation](https://www.daytona.io/docs/billing#balances) excludes GPU sandboxes from free-credit use. Do not describe the previously observed free-compute promotion as covering the GPU rows.

The USD price book remains unchanged in this follow-up: a complete new dated feed/price review and owner decision are separate from confirming these public terms. No spend, account, provider eligibility or operational terms were changed.

### Weekly checklist

1. Read each listed source and confirm prices, billing units, regions, credits, and interruption/storage terms.
2. Check the production status page and record the HTTP result; use the approved host tooling for any deeper read-only check. Never print secrets.
3. Update only evidenced rows and the review dates. Keep uncertain offers out of public USD comparisons.
4. Open a PR, and leave owner-dependent currency/legal choices for owner review.
