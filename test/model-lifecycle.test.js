'use strict';
// How a model came and went, from OpenVibe.AI's catalog `lifecycle` (12-05): a model the newer-model probe switched on
// in the last 30 days is "New" in the list; its page says when, after which model, a newer version when one is out,
// and that a provider brought it back. Nothing is shown for a model with no story.
const assert = require('assert');
const { modelsPage, modelPage } = require('../server/views/exchange');

const now = Date.now();
const offer = (lifecycle) => ({ provider: 'gemini', provider_name: 'Google', model: 'gemini-3.8-flash', kind: 'chat', trust: 'first-party', access: 'AUTHORIZED_WHOLESALE', status: 'up',
    price: { in: 0.75, out: 3.75, cached: null }, speed: { p50_ms: 900, p95_ms: 2000, ttft_ms: 400 }, uptime: 0.99, error_rate: 0.01, lifecycle });
const model = (lifecycle) => ({ slug: 'google/gemini-3.8-flash', name: 'Gemini 3.8 Flash', family: 'Gemini', canonical: 'google/gemini-3.8-flash', offers: [offer(lifecycle)] });

const fresh = { switched_on_at: new Date(now - 2 * 86400000).toISOString(), successor_of: 'gemini-2.5-flash', superseded_by: null, restored_at: null };
const page = modelPage({ model: model(fresh), viewer: null });
assert.match(page, /Switched on \d{4}-\d{2}-\d{2}, after gemini-2\.5-flash: it answered our test request\./);
assert.doesNotMatch(page, /A newer version is out/);

const old = modelPage({ model: model({ switched_on_at: '2026-01-01T00:00:00Z', successor_of: null, superseded_by: 'gemini-4-flash', restored_at: '2026-12-01T00:00:00Z' }), viewer: null });
assert.match(old, /A newer version is out: <a href="\/models\?q=gemini-4-flash">gemini-4-flash<\/a>\./);
assert.doesNotMatch(old, /Switched on/, 'switched on long ago is not news');
assert.match(old, /Back since 2026-12-01/);

const plain = modelPage({ model: model(null), viewer: null });
assert.doesNotMatch(plain, /Switched on|A newer version|Back since/);

// The list marks it New.
const list = modelsPage({ catalog: { models: [model(fresh)], providers: [] }, viewer: null });
{
    assert.match(list, />New</, 'the list says New');
    const quiet = modelsPage({ catalog: { models: [model(null)], providers: [] }, viewer: null });
    assert.doesNotMatch(quiet, />New</);
}
console.log('model lifecycle: New in the list, the story on the page');
