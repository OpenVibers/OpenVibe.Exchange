'use strict';
// A model whose every offer is down says so in plain words and gives a way that works now (UI note #213, Codex 12-08:
// the one offer said "off until the owner turns it on", with a Try it that could not answer).
//   node test/model-unavailable.test.js
const assert = require('assert');
const { modelPage } = require('../server/views/exchange');

const offer = (status, extra = {}) => ({ provider: 'meta', provider_name: 'Meta Model API', model: 'muse-ember', kind: 'chat', trust: 'first-party', access: 'AUTHORIZED_WHOLESALE', status,
    status_reason: status === 'down' ? 'not offered right now' : null, price: { in: 0.1, out: 0.5, cached: null }, speed: { p50_ms: null, p95_ms: null, ttft_ms: null },
    uptime: null, error_rate: null, ...extra });
const model = (offers) => ({ slug: 'meta/muse-ember-1.0', name: 'Muse Ember 1.0', family: 'Muse', canonical: 'meta/muse-ember-1.0', offers });

const down = modelPage({ model: model([offer('down')]), viewer: null });
assert.match(down, /<strong>Muse Ember 1\.0 is unavailable right now:<\/strong> no offer serves it\./, 'every offer down: the model says it is unavailable');
assert.match(down, /Use <code>openvibe\/auto<\/code> and the router answers with a model that works/, 'and a way that works now');
assert.match(down, /href="https:\/\/openvibe\.compare\/ai\/models\/meta%2Fmuse-ember-1\.0">compare it with another model<\/a>/, 'and the comparison');
assert.ok(!/class="ex-mini"[^>]*>Try it</.test(down), 'no Try it on an offer that cannot answer');
assert.ok(!/owner turns it on/.test(down), 'no owner wording');

const mixed = modelPage({ model: model([offer('down'), offer('up', { provider: 'other', provider_name: 'Other' })]), viewer: null });
assert.ok(!/is unavailable right now/.test(mixed), 'one offer up: no unavailable notice');
assert.match(mixed, /class="ex-mini"[^>]*>Try it</, 'the up offer keeps its Try it');
console.log('model-unavailable: every offer down says so with openvibe/auto and the comparison; no dead Try it: passed');
