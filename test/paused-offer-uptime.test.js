'use strict';
// A pause belongs to one offer, not to the whole model. Check both pages and their Markdown inputs.
const assert = require('node:assert/strict');
const { modelPage, statusPage } = require('../server/views/exchange');
const { createAgentPages } = require('../server/agent-pages');
const { createFakeAi } = require('./helpers/ai');

const end = Date.parse('2026-11-20T16:30:00Z');
const until = '2026-11-20T17:30:00+01:00';
const label = 'Paused until 2026-11-20 16:30 UTC';
const ai = createFakeAi();
const catalog = ai.catalogData, model = catalog.models[0];
const [paused, live] = model.offers;
Object.assign(paused, { status: 'down', uptime: 0.987, paused_until: until });
live.uptime = 0.875;
const pages = now => [modelPage({ model, viewer: null, now }), statusPage({ catalog, usage: {}, now })];
function checkPause(html) {
    assert.ok(html.includes(label), 'the paused offer names its end in UTC');
    assert.ok(!html.includes('98.7%'), 'no historical percentage in place of the pause');
    assert.ok(html.includes('87.5%'), 'the other offer still shows its own uptime');
}

(async () => {
    for (const html of pages(end - 1)) checkPause(html);
    const twins = createAgentPages({ ai, config: { baseUrl: 'https://fixture.invalid' }, s: { now: () => end - 1 } });
    for (const path of ['/m/' + model.slug, '/status']) checkPause((await twins.renderPublicPage(path)).html);
    for (const now of [end, end + 1]) for (const html of pages(now)) {
        assert.ok(!html.includes('Paused until'), 'a cached pause expires at the deadline');
        assert.ok(html.includes('98.7%'));
    }
    for (const bad of [undefined, null, '', 'not a date', '2026-11-31T17:30:00Z', '2099-01-01T00:00:00Z<bad>']) {
        paused.paused_until = bad;
        for (const html of pages(end - 1)) {
            assert.ok(!html.includes('Paused until'));
            assert.ok(html.includes('98.7%'));
        }
    }
    paused.uptime = null;
    paused.paused_until = new Date(end).toISOString();
    for (const html of pages(end - 1)) checkPause(html);
    assert.ok(pages(end)[1].includes('no traffic'));
    console.log('paused-offer-uptime: model, status, twins, expiry, invalid dates and unmeasured offers passed');
})().catch(err => { console.error(err); process.exitCode = 1; });
