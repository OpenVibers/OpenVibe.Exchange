'use strict';
// The compute price book: provider tariffs, read by hand from each provider's own public price page.
//
//   provider   page read                             read on      what was read there
//   baseten    https://www.baseten.co/pricing        2026-12-29   Sandboxes: CPU $0.0655/vCPU/hr, memory $0.0211/GiB/hr; snapshots
//                                                                 $0.20/GiB/month, volumes $0.16/GiB/month, images $0.045/GiB/month
//   daytona    https://www.daytona.com/pricing       2026-12-29   (daytona.io/pricing now forwards here) RTX 4090 $0.57/h preemptible,
//                                                                 $0.99/h on-demand; billed per second; Starter has no non-preemptible
//                                                                 GPUs (Team, $250/month + compute, has them); free credits do not
//                                                                 apply to GPU sandboxes; computers by the core: core $0.1008/h on-demand
//                                                                 (AMD Zen 3, Intel Ice Lake, AWS Graviton 4), memory $0.0162/GiB/h, 2 GiB
//                                                                 a core by default, ephemeral disk $0; "One core is equivalent to 2 vCPUs
//                                                                 where SMT is available and enabled, and 1 vCPU otherwise"
//   e2b        https://e2b.dev/pricing                2026-12-29   vCPU $0.000014/s, memory $0.0000045/GiB/s; Hobby free with a one-time
//                                                                 $100 credit, sessions up to 1 hour, 10 concurrent sandboxes
//   fly        https://docs.fly.io/about/pricing      2026-12-29   shared-cpu-2x with 2GB RAM $13.39/month in iad and ewr (30 days of runtime),
//                                                                 billed by the second while running
//   tierhive   https://tierhive.com/api/pricing.php   2026-12-29   the page's own price feed, in tokens: RAM 0.0000009/MB/h, fast disk
//                                                                 0.00002/GB/h, DHCP 0.000001/h, lowest CPU/IOPS/network tiers 0;
//              https://tierhive.com/                 2026-12-29   "1 Token = $1 USD", "a $3 minimum top up is required after registration",
//                                                                 hourly billing, NAT IPv4, 20 locations, up to 8GB RAM where a location has it
//   runpod     https://www.runpod.io/pricing          2026-12-29   RTX 4090 pod $0.89/hr (Secure Cloud on its RTX 4090 page); no spot or
//                                                                 preemptible pods: "on-demand resources ... cannot be displaced"
//
// Every row keeps the page it was read from (source) and the day it was read (checked_at); expires_at is the day it
// must be read again (a week on). A page that cannot be read, or a price whose unit cannot be converted for sure,
// leaves its row as it was, with its old date: the page then says the row is old. A price is never guessed.
// The review record, with the next due date, is docs/compute-prices-weekly.md.
const DAY = 24 * 60 * 60 * 1000;
const read = (iso) => ({ checked_at: iso, expires_at: Date.parse(iso) + 7 * DAY });
const today = read('2026-12-29T00:00:00Z');
const checked_at = today.checked_at;   // the newest reading; each row carries its own
const cpu = (provider, region, hourly, source, extra = {}) => ({ id: `${provider}-${region}-2x4`, provider, region,
    kind: 'cpu', cpu: 2, ram_mb: 4096, gpu_mb: 0, currency: 'USD', hourly, per_second: hourly / 3600,
    billing_seconds: 1, ...today, source, ...extra });
const gpu4090 = (id, provider, hourly, source, extra) => ({ id, provider, kind: 'gpu', gpu: 'RTX 4090', gpu_mb: 24576, currency: 'USD',
    hourly, per_second: hourly / 3600, ...today, source, ...extra });
// Daytona sells computers by the core (12-29), and a core is 1 or 2 vCPUs: its page does not say which a sandbox gets.
// So the row sells what the page sells, 1 core and 2 GB (its default memory per core), with cores: 1 and no vCPU count
// (cpu: null), and is never ranked against a row priced by the vCPU. Each number is the page's; the note shows the sum.
// These rows replace daytona-us-2x4 and daytona-eu-2x4 (2 vCPU, 4 GB, priced by the vCPU on 12-12), which the page no
// longer sells: retired as the review record says, by taking the rows out (docs/compute-prices-weekly.md, 12-29).
const CORE_HOUR = .1008, GIB_HOUR = .0162;
const daytonaCore = (region, extra) => {
    const hourly = Math.round((CORE_HOUR + 2 * GIB_HOUR) * 1e6) / 1e6;
    return { id: `daytona-${region}-1core-2gb`, provider: 'daytona', region, kind: 'cpu', cpu: null, cores: 1, ram_mb: 2048, gpu_mb: 0,
        currency: 'USD', hourly, per_second: hourly / 3600, billing_seconds: 1, ...today, source: 'https://www.daytona.com/pricing',
        note: `$${CORE_HOUR}/h a core + 2 × $${GIB_HOUR}/h a GB of memory = $${hourly}/h. A core is 1 or 2 vCPUs, the provider does not say which.`,
        ...extra };
};
const prices = [
    cpu('baseten', 'us-pdx-1', 2 * .0655 + 4 * .0211, 'https://www.baseten.co/pricing'),
    cpu('baseten', 'eu-lon-1', 2 * .0655 + 4 * .0211, 'https://www.baseten.co/pricing'),
    ...['us', 'eu'].map(region => daytonaCore(region, region === 'us' ? { promotion: '$100 in free compute for adding a card and $100 for verifying email (personal organizations)' } : {})),
    cpu('e2b', 'provider-default', 3600 * (2 * .000014 + 4 * .0000045), 'https://e2b.dev/pricing', { promotion: 'Hobby is free with a one-time $100 credit; sessions up to 1 hour, 10 concurrent sandboxes' }),
    // Fly publishes shared-cpu-2x with 2GB RAM at $13.39 for 720 hours in iad/ewr. The ids stay: OpenVibe.Run pins them.
    ...['iad', 'ewr'].map(region => cpu('fly', region, 13.39 / 720, 'https://docs.fly.io/about/pricing', { id: `fly-${region}-2x2`, ram_mb: 2048 })),
    // Daytona's own price page calls the cheap RTX 4090 tier "Preemptible": the machine may be reclaimed. The row says
    // it too and carries interruptible for the filters that ask. The page sells non-preemptible GPUs from Team up.
    gpu4090('daytona-4090-preemptible', 'daytona', .57, 'https://www.daytona.com/pricing', { interruptible: true }),
    gpu4090('daytona-4090-ondemand', 'daytona', .99, 'https://www.daytona.com/pricing', { interruptible: false, plan: 'Team plan or above ($250/month plus use)' }),
    // TierHive: hourly NAT VPS, the same price in each location that has the RAM (feed max_ram_mb on 12-29: 10 locations
    // up to 8 GB, 9 up to 4 GB, Tokyo 1 GB). The price is its feed's per-resource rates at the lowest tiers, DHCP
    // included, 1 token = $1 as its own page says. Billed by the hour.
    ...[[128, 1, 20], [2048, 25, 19], [4096, 50, 19], [8192, 50, 10]].map(([ram, disk, locations]) => {
        const hourly = Math.round((ram * .0000009 + disk * .00002 + .000001) * 1e6) / 1e6;
        return { id: `tierhive-${ram}mb`, provider: 'tierhive', region: 'global', locations, kind: 'vps', cpu: null, ram_mb: ram, disk_gb: disk, gpu_mb: 0,
            network: 'nat-ipv4', currency: 'USD', hourly, per_second: hourly / 3600, billing_seconds: 3600, ...today,
            source: 'https://tierhive.com/api/pricing.php' };
    }),
    gpu4090('runpod-4090-pod', 'runpod', .89, 'https://www.runpod.io/pricing', { interruptible: false }),
];
// The rows to read again: past their review date at `now`. Nothing fetches a provider by itself; this names them for
// the page, the JSON and the test, so an old row is seen.
const due = (now = Date.now(), list = prices) => list.filter((p) => !(Number.isFinite(p.expires_at) && now < p.expires_at));
// What GET /api/compute/prices answers: the book, plus the ids due at the moment it is asked.
const book = (now = Date.now()) => ({ checked_at, prices, due: due(now).map((p) => p.id) });
module.exports = { DAY, checked_at, prices, due, book };
