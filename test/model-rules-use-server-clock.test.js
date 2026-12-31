'use strict';
// Exercise the registered public model-page GET with only synthetic catalog and response objects.
// No app boot, sign-in, sockets, database, provider calls or model runs.
const assert = require('node:assert/strict');
const originalFetch = globalThis.fetch;
const originalNow = Date.now;
let attemptedFetches = 0;
globalThis.fetch = async () => { attemptedFetches++; throw Error('No external requests in this test'); };
const { createPageRoutes } = require('../server/http/pages');
const { modelPage } = require('../server/views/exchange');
const { rulesOf } = require('../server/company-rules');
const { rulesList } = require('../server/views/company-rules');

const boundary = Date.parse('2026-12-24T00:00:00.000Z');
const DAY = 86_400_000;
const line = (says, read_on) => ({ says, read_on, source: 'https://fixture.invalid/policy' });
const model = {
    slug: 'fixture/clock', canonical: 'fixture/clock', name: 'Clock fixture', family: 'Fixture',
    offers: [], rules: {
        company: 'Fixture company',
        age: line('Boundary rule', '2026-12-24'),
        business: line('Previously read rule', '2026-12-23'),
        may_not: [line('Next day rule', '2026-12-25')],
    },
};
const block = html => {
    const at = html.indexOf('id="rules"');
    assert.ok(at > 0, 'the model page contains the company rules');
    return html.slice(html.lastIndexOf('<section', at), html.indexOf('</section>', at) + '</section>'.length);
};

async function renderAt(serverNow, ambientNow, routePath = '/m/:org/:model') {
    Date.now = () => ambientNow;
    let clockReads = 0;
    const router = createPageRoutes({
        config: { baseUrl: 'https://fixture.invalid' },
        s: { now: () => { clockReads++; return serverNow; } },
        ai: { catalog: async () => ({ models: [model] }) },
        history: { capture: async () => {} },
        analysis: { model: async () => null },
        log: { warn: msg => { throw Error(msg); } },
    });
    const layer = router.stack.find(l => l.route?.path === routePath);
    assert.ok(layer, 'the real public model page route is registered');
    // Call only that registered handler, with its real renderer and a response which stays in memory.
    const req = { method: 'GET', params: { org: 'fixture', model: 'clock', id: 'fixture/clock' },
        query: {}, originalUrl: routePath.replace(':org/:model', 'fixture/clock').replace(':id', 'fixture%2Fclock'),
        viewer: { kind: 'anonymous' } };
    const response = await new Promise((resolve, reject) => {
        const headers = new Map();
        const res = {
            get(name) { return headers.get(name); },
            set(name, value) { headers.set(name, value); return this; },
            status(n) { this.statusCode = n; return this; },
            type() { return this; },
            send(html) { resolve({ status: this.statusCode, html: String(html) }); return this; },
        };
        layer.route.stack[0].handle(req, res, reject);
    });
    assert.equal(response.status, 200);
    return { body: block(response.html), clockReads };
}

(async () => {
    const failures = [];
    for (const [label, when, ambient, boundaryShown, nextShown] of [
        ['1 ms before midnight', boundary - 1, boundary + 6 * DAY, false, false],
        ['at midnight', boundary, boundary - DAY, true, false],
        ['1 ms after midnight', boundary + 1, boundary - DAY, true, false],
        ['next midnight', boundary + DAY, boundary - DAY, true, true],
    ]) {
        const { body, clockReads } = await renderAt(when, ambient);
        try {
            assert.equal(body.includes('Boundary rule'), boundaryShown, label + ': rule follows the server clock');
            assert.ok(body.includes('Previously read rule'), label + ': already read rule remains');
            assert.equal(body.includes('Next day rule'), nextShown, label + ': future date stays unknown');
            // Compare calls rulesOf(found, now()) and renders this same list.
            assert.ok(body.includes(rulesList(rulesOf(model, when), { kept: '' })), label + ': same rules as Compare at the same clock');
            assert.equal(clockReads, 1, label + ': one server-clock value for the model page');
        } catch (e) { failures.push(e); }
        console.log(label, 'boundary shown:', body.includes('Boundary rule'), 'next shown:', body.includes('Next day rule'), 'clock reads:', clockReads);
    }
    // Both old URL forms share renderModel. Direct renderer callers without an injected value still work.
    for (const route of ['/models/:id', '/models/:org/:model']) {
        const { body } = await renderAt(boundary - 1, boundary + DAY, route);
        try { assert.ok(!body.includes('Boundary rule'), route + ': same clock as the canonical page'); }
        catch (e) { failures.push(e); }
    }
    Date.now = () => boundary;
    assert.ok(block(modelPage({ model, viewer: null })).includes('Boundary rule'), 'standalone rendering defaults to today');
    assert.equal(attemptedFetches, 0, 'no external reads');
    if (failures.length) throw new AggregateError(failures, `${failures.length} server-clock assertions failed`);
    console.log('model-rules-use-server-clock: UTC boundaries and both aliases agree');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => {
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
});
