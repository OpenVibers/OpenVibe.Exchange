'use strict';
// Free is claimed only when AI says it is free now (plan 376): a free-tier offer whose current availability is missing
// (free_now absent, an older or partial catalog) shows no Free to try, no free messages stat, and does not rank as free.
//   node test/free-now.test.js
const assert = require('assert');
const { freeNow, freePaused, freeAvailable } = require('../server/free-now');
const { home, modelsPage, modelPage } = require('../server/views/exchange');
const platform = require('../server/views/platform');
const { candidatesOf } = require('../server/http/arena');

const offer = (extra = {}) => ({ provider: 'deepseek', provider_name: 'DeepSeek', model: 'deepseek-chat', trust: 'first-party', status: 'up',
    free: false, free_tier: true, price: { in: 0.28, out: 0.42, cached: null }, speed: { p50_ms: 400, p95_ms: 900 }, uptime: 0.99, ...extra });
const model = (offers, extra = {}) => ({ slug: 'deepseek/deepseek-chat', canonical: 'deepseek/deepseek-chat', name: 'DeepSeek Chat', family: 'DeepSeek',
    kind: 'chat', type: 'chat', context: 131072, requests_7d: 10, requests_today: 1, offers, ...extra });
const catalogOf = (offers, extra = {}) => ({ generated_at: '2026-12-22T09:00:00Z', window_days: 7, models: [model(offers)], ...extra });
const usage = { today: { requests: 0 }, totals: { requests: 0 }, by_day: [], by_model: [], by_product: [] };
const config = { chat: { perDay: 50 } };

// The rule itself.
assert.strictEqual(freeNow(offer()), false, 'free_tier without free_now is not free now');
assert.strictEqual(freeNow(offer({ free_now: true })), true, 'AI says free now');
assert.strictEqual(freeNow(offer({ free_now: true, status: 'down' })), false, 'a down offer is never free now');
assert.strictEqual(freePaused(offer()), false, 'a missing flag is unknown, not paused');
assert.strictEqual(freePaused(offer({ free_now: false })), true);
assert.strictEqual(freeAvailable({}), false, 'a catalog without free_available makes no free claim');
assert.strictEqual(freeAvailable({ free_available: true }), true);

// Availability missing: no free claim on any page.
const unknown = catalogOf([offer()]);
for (const [page, html] of [
    ['model page', modelPage({ model: model([offer()]), viewer: null })],
    ['models list', modelsPage({ catalog: unknown })],
    ['home', home({ catalog: unknown, usage, viewer: null, config })],
    ['platform models', platform.modelsPage({ catalog: unknown })],
]) {
    assert.ok(!html.includes('Free to try'), `${page}: no Free to try without free_now`);
    assert.ok(!html.includes('Free paused'), `${page}: no Free paused without free_now`);
}
assert.ok(!home({ catalog: unknown, usage, viewer: null, config }).includes('messages free every day'), 'no free messages stat without free_available');
assert.strictEqual(candidatesOf(unknown)[0].free, false, 'the arena does not rank it as free');

// AI says free now: the claim is made.
const now = catalogOf([offer({ free_now: true })], { free_available: true });
assert.ok(modelPage({ model: model([offer({ free_now: true })]), viewer: null }).includes('Free to try'));
assert.ok(modelsPage({ catalog: now }).includes('Free to try'));
assert.ok(home({ catalog: now, usage, viewer: null, config }).includes('messages free every day'));
assert.strictEqual(candidatesOf(now)[0].free, true);
console.log('free-now: free is claimed only when AI says free now; a missing flag makes no claim: passed');
