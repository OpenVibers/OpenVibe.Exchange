'use strict';
// Exchange in the one feed (12-11): new models are one card per provider and sync, retired ones are not news, and every
// card is one Network takes (Shared's normaliseItem).
const assert = require('assert');
const { feedItems, ORIGIN } = require('../server/feed-items');
const { normaliseItem } = require('openvibe-shared/feed-source');

const now = Date.parse('2026-12-11T12:00:00Z');
const ev = (sync, provider, model, type = 'model.added', at = '2026-12-11T06:03:58.616Z') => ({ id: `${sync}:${model}`, type, provider, model, occurred_at: at, sync_id: sync });
const events = [
    ...['claude-fable-5-2', 'claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5', 'claude-sonnet-5', 'claude-fable-5', 'claude-opus-4-8'].map((m) => ev(56, 'anthropic', m)),
    ev(61, 'gemini', 'gemini-transcribe-1', 'model.added', '2026-12-11T11:31:54Z'),
    ...Array.from({ length: 50 }, (_, i) => ev(52, 'openrouter', `old-${i}`, 'model.retired', '2026-12-10T10:00:00Z')),
    ev(10, 'mistral', 'too-old', 'model.added', '2026-11-01T00:00:00Z'),
    ev(70, 'Bad Provider', 'x'),
];
const items = feedItems(events, { now });
assert.deepStrictEqual(items.map((x) => x.id), ['added-61-gemini', 'added-56-anthropic'], 'newest first; retired, old and odd providers out');
assert.strictEqual(items[0].title, 'New on Exchange: gemini-transcribe-1 from Google');
assert.strictEqual(items[1].title, 'New on Exchange: 7 models from Anthropic');
assert.match(items[1].text, /claude-fable-5-2, .*and 1 more\.$/);
assert.strictEqual(items[1].url, `${ORIGIN}/models?provider=anthropic`);
for (const x of items) assert.ok(normaliseItem(x, { origin: ORIGIN }), `Network takes ${x.id}`);
assert.strictEqual(feedItems(Array.from({ length: 30 }, (_, i) => ev(100 + i, 'openai', `m${i}`)), { now, limit: 50 }).length, 12, 'never a flood');
assert.deepStrictEqual(feedItems(null, { now }), []);
console.log('feed-items: one card per provider and sync, retired and old left out, Network takes each');
