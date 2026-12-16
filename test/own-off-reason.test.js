'use strict';
// The private endpoint page says why it is off in true words (12-16, Codex's UI note #1303: AI answered "off" without a
// reason and the page said "The endpoint service is not reachable right now" while quotes worked). Off with no reason:
// switched off, and the prices can still be compared; AI's own reason when it gives one; unreachable only without an answer.
const assert = require('assert');
const views = require('../server/views/exchange');
const page = (status) => views.ownPage({ status, endpoints: [], signedIn: false });
const off = page({ enabled: false, reason: '', reasons: [], models: [{ key: 'deepseek-r1-32b', display_name: 'DeepSeek R1 32B' }] });
assert.ok(off.includes('Private endpoints are switched off for now: nothing can be rented yet. You can still compare'), 'switched off, in words');
assert.ok(!off.includes('not reachable'), 'never "not reachable" when AI answered');
assert.ok(off.includes('action="/own/quote"'), 'and the price comparison is there');
assert.ok(page({ enabled: false, reason: 'No GPU provider key yet.', models: [] }).includes('No GPU provider key yet.'), 'AI\'s own reason when it gives one');
assert.ok(page(null).includes('The endpoint service is not reachable right now.'), 'unreachable only when AI did not answer');
console.log('own-off-reason: off says switched off; unreachable only when AI did not answer');
