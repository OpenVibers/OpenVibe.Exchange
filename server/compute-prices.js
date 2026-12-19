'use strict';
// The compute price book: provider tariffs, read by hand from each provider's own public price page.
//
//   provider   page                                  read on      what was read there
//   baseten    https://www.baseten.co/pricing        2026-12-19   CPU $0.0655/vCPU/hr, memory $0.0211/GiB/hr;
//                                                                 snapshots $0.20/GiB/month, volumes $0.16/GiB/month,
//                                                                 images $0.045/GiB/month; no compute promotion listed
//   daytona    https://www.daytona.io/pricing         2026-12-19   vCPU $0.0504/h, memory $0.0162/GiB/h, storage $0.000108/GiB/h (5 GiB free);
//                                                                 Windows adds $0.0858/vCPU/h; GPU preemptible RTX 4090 $0.57/h,
//                                                                 on-demand RTX 4090 $0.99/h; $200 in free compute included
//   e2b        https://e2b.dev/pricing                2026-12-19   vCPU $0.000014/s, memory $0.0000045/GiB/s; Hobby free with $100 in credits,
//                                                                 sessions up to 1 hour, 10 concurrent sandboxes
//   fly        https://fly.io/pricing                 2026-12-19   performance-1x (1 dedicated CPU, 2 GB RAM) $0.0458/h;
//                                                                 region prices vary, so the row uses provider-default region
//   tierhive   https://tierhive.com/api/pricing.php   2026-12-19   public feed returns token-denominated rates; excluded from USD
//                                                                 comparisons until the token/USD conversion and top-up terms are verified
//   runpod     https://www.runpod.io/gpu-models/rtx-4090 2026-12-19 RTX 4090 pod $0.89/hr (Secure Cloud); the page also publishes a Community
//                                                                 Cloud RTX 4090 at $0.34/hr, which is not published here: the page does
//                                                                 not say whether a community pod can be stopped, and a price without
//                                                                 that answer is not one to offer
//
// Every row keeps the page it was read from (source) and the day it was read (checked_at); expires_at is the day it
// must be read again. A price that cannot be read from the provider's page is never published: the row is left out
// rather than guessed, and the page says the list is past its review date. No automatic stale-price purchases.
const checked_at = '2026-12-19T00:00:00Z';   // weekly provider-page refresh; see docs/compute-prices-weekly.md
const expires_at = Date.parse('2026-12-26T00:00:00Z');
const cpu = (provider, region, hourly, source, extra = {}) => ({ id: `${provider}-${region}-2x4`, provider, region,
    kind: 'cpu', cpu: 2, ram_mb: 4096, gpu_mb: 0, currency: 'USD', hourly, per_second: hourly / 3600,
    billing_seconds: 1, checked_at, expires_at, source, ...extra });
const prices = [
    cpu('baseten', 'us-pdx-1', 2 * .0655 + 4 * .0211, 'https://www.baseten.co/pricing'),
    cpu('baseten', 'eu-lon-1', 2 * .0655 + 4 * .0211, 'https://www.baseten.co/pricing'),
    cpu('daytona', 'us', 2 * .0504 + 4 * .0162, 'https://www.daytona.io/pricing', { disk_gb: 5, promotion: '$200 in free compute included; expiry must be confirmed in the account' }),
    cpu('daytona', 'eu', 2 * .0504 + 4 * .0162, 'https://www.daytona.io/pricing', { disk_gb: 5 }),
    cpu('e2b', 'provider-default', 3600 * (2 * .000014 + 4 * .0000045), 'https://e2b.dev/pricing', { promotion: 'Hobby is free with $100 in credits; sessions up to 1 hour, 10 concurrent sandboxes' }),
    // Fly's current 2 GB preset is performance-1x. Prices vary by region, so avoid a false iad/ewr equivalence.
    cpu('fly', 'provider-default', .0458, 'https://fly.io/pricing', { id: 'fly-provider-default-performance-1x', cpu: 1, ram_mb: 2048, cpu_type: 'performance-1x' }),
    // Daytona's own price page calls the cheap RTX 4090 tier "Preemptible": the machine may be interrupted. The
    // page says so in those words, so the row says it too and carries interruptible for the filters that ask.
    { id: 'daytona-4090-preemptible', provider: 'daytona', kind: 'gpu', gpu: 'RTX 4090', gpu_mb: 24576, currency: 'USD', hourly: .57, per_second: .57/3600, interruptible: true, checked_at, expires_at, source: 'https://www.daytona.io/pricing' },
    { id: 'daytona-4090-ondemand', provider: 'daytona', kind: 'gpu', gpu: 'RTX 4090', gpu_mb: 24576, currency: 'USD', hourly: .99, per_second: .99/3600, interruptible: false, checked_at, expires_at, source: 'https://www.daytona.io/pricing' },
    { id: 'runpod-4090-pod', provider: 'runpod', kind: 'gpu', gpu: 'RTX 4090', gpu_mb: 24576, currency: 'USD', hourly: .89, per_second: .89/3600, checked_at, expires_at, source: 'https://www.runpod.io/gpu-models/rtx-4090' },
];
module.exports = { checked_at, prices };
