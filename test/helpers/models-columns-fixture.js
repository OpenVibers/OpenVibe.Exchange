'use strict';
// Each offer carries the access AI sends (server/offer-rights.js: an offer without one is not sold here).
const offer = (provider, provider_name, price, speed, uptime) => ({ provider, provider_name, status: 'up', access: 'AUTHORIZED_WHOLESALE', price, speed, ...(uptime === undefined ? {} : { uptime }) });
const model = (slug, name, context, offers, extra = {}) => ({ slug: 'fixture/' + slug, name, family: 'Fixture family', type: 'chat', context, offers, ...extra });
const catalog = { models: [
    model('alpha', 'Alpha Vision', 262144, [
        offer('google', 'Google AI Studio (Gemini API)', { in: .15, out: .62 }, { p50_ms: 1700, tokens_per_second: 45 }, .978),
        offer('other', 'Other Cloud', { in: 2, out: 3 }, { p50_ms: 800 }, .55),
    ], { requests_7d: 40000, capabilities: { vision: true, tools: true }, open_weights: true }),
    model('beta', 'A very long model name that should not make a desktop row taller or move the other columns', 1048576, [
        offer('free', 'A very long cloud name for the wrapping and truncation check', { in: 0, out: 0 }, { p50_ms: 0 }, 0),
    ], { requests_7d: 20000, capabilities: { json: true } }),
    model('gamma', 'Gamma tiny price', null, [offer('other', 'Other Cloud', { in: null, out: .00000000000123456 }, { p50_ms: null })], { requests_7d: 10000 }),
    model('delta', 'Delta unknowns', null, [offer('other', 'Other Cloud', null, null)]),
    // Three badges: the selected offer is fixed-price, AI says its free tier is paused, the other offer is not free-tier, 18+.
    model('epsilon', 'Epsilon three badges', 32768, [
        { ...offer('fixed', 'Fixed Cloud', { in: .1, out: .2 }, { p50_ms: 900 }, .99), fixed_price: true, free_tier: true, free_now: false },
        { ...offer('other', 'Other Cloud', { in: 1, out: 2 }, { p50_ms: 700 }, .9), free_tier: false },
    ], { uncensored: true }),
    // Four badges, the most a row can carry: no price, free tier paused, 18+ and fixed price.
    model('zeta', 'Zeta four badges', null, [
        { ...offer('fixed', 'Fixed Cloud', null, null), fixed_price: true, free_tier: true, free_now: false },
    ], { uncensored: true }),
] };
const directory = { models: [{ id: 'fixture/offline', name: 'Offline example', provider: 'other', provider_name: 'Other Cloud', status: 'preview' }] };
module.exports = { catalog, directory };
