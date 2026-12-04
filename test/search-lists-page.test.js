'use strict';
// Exchange's lists page (12-04, the owner's Exa ask: Exa's Websets on AI's /v1/search/lists): the form becomes the
// list's ask (conditions a line each, "name: what to find" columns), the person's own session makes and reads it, a
// list's page shows each one with its answers, reasons and sources and follows the build, the CSV is safe to open in a
// spreadsheet, and a cross-site post is refused.
const assert = require('assert');
const express = require('express');
const { createServer } = require('http');
const { createSearchListRoutes } = require('../server/http/search-lists');
const views = require('../server/views/search-lists');

const ID = 'slst_01JAB2C3D4E5F6G7H8J9K0MNPQ';
const LIST = {
    id: ID, status: 'verifying', query: 'lantern makers in Lisbon', entity: 'company', count: 10, candidates: 4, verified: 2, matched: 1, cost_usd: 0, max_cost_usd: 0, billing: 'free_only',
    criteria: ['Based in Lisbon', 'Founded in 2020 or later'], enrichments: [{ name: 'staff', type: 'number', instructions: 'How many work there' }, { name: 'site', type: 'url', instructions: 'Its website' }],
    created_at: '2026-12-04T10:00:00.000Z', finished_at: null,
    items: [
        { name: 'Alfama Lanterns', url: 'https://alfama.example/', status: 'match', criteria: {
            'Based in Lisbon': { value: 'yes', reason: 'In Alfama.', citations: [{ n: 1, title: 'Alfama', url: 'https://alfama.example/' }] },
            'Founded in 2020 or later': { value: 'yes', reason: 'Founded 2021.', citations: [] } }, enrichments: { staff: 4, site: 'https://alfama.example/' }, sources: [{ title: 'Alfama', url: 'https://alfama.example/' }] },
        { name: '=HYPERLINK("x")', url: null, status: 'partial', criteria: { 'Based in Lisbon': { value: 'yes' }, 'Founded in 2020 or later': { value: 'unknown', reason: 'Not said.' } }, enrichments: { staff: null, site: null }, sources: [] },
    ],
};

(async () => {
    let pass = 0;
    const ok = (m) => { pass++; console.log(`  ✓ ${m}`); };
    assert.deepStrictEqual(views.columnsOf('Founded: The year it was founded\nWebsite: its home page\n\nfunding round: The money raised\nFounded: again\n2nd office'), [
        { name: 'founded', type: 'number', instructions: 'The year it was founded' },
        { name: 'website', type: 'url', instructions: 'its home page' },
        { name: 'funding_round', type: 'text', instructions: 'The money raised' },
        { name: 'c_2nd_office', type: 'text', instructions: '2nd office' },
    ]);
    assert.deepStrictEqual(views.linesOf('a\n\n b \nc\nd\ne\nf', 5, 300), ['a', 'b', 'c', 'd', 'e']);
    assert.deepStrictEqual(views.namesOf('Alfama Lanterns https://alfama.example/\n\nTejo Light Works\nalfama lanterns\nPorto Lamps, https://porto.example'), [
        { name: 'Alfama Lanterns', url: 'https://alfama.example/' }, 'Tejo Light Works', { name: 'Porto Lamps', url: 'https://porto.example' }]);
    ok('conditions a line each; "name: what to find" columns, named and typed');

    const calls = [];
    let refuse = null;
    const ai = { meRequest: async (token, path, { method = 'GET', body } = {}) => {
        calls.push([token, method, path, body]);
        if (refuse) { const e = Object.assign(new Error(refuse.message), { status: refuse.status }); refuse = null; throw e; }
        if (method === 'POST' && path === '/v1/search/lists') return { ...LIST, id: ID };
        if (path === '/v1/search/lists') return { data: [LIST] };
        if (path.startsWith(`/v1/search/lists/${ID}`)) return method === 'GET' ? LIST : { ...LIST, status: 'cancelled' };
        throw Object.assign(new Error('no'), { status: 404 });
    } };
    const app = express();
    app.use((req, res, next) => { if (req.get('x-user')) req.viewer = { kind: 'user', subject: 'usr_x', token: 'their-session' }; next(); });
    app.use(createSearchListRoutes({ config: { baseUrl: 'https://openvibe.exchange', api: { publicUrl: 'https://api.openvibe.exchange' } }, ai }));
    const server = createServer(app).listen(0);
    const base = `http://127.0.0.1:${server.address().port}`;
    const go = (path, { user = true, method = 'GET', form = null, site = 'same-origin' } = {}) => fetch(base + path, {
        method, redirect: 'manual',
        headers: { ...(user ? { 'x-user': '1' } : {}), ...(form ? { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': site } : {}) },
        ...(form ? { body: new URLSearchParams(form).toString() } : {}),
    });
    try {
        const out = await go('/search/lists', { user: false });
        const anon = await out.text();
        assert.match(anon, /Sign in to build a list/);
        assert.match(anon, /api\.openvibe\.exchange\/v1\/search\/lists/, 'the API is shown to everyone');
        assert.strictEqual(calls.length, 0, 'nothing asked of AI for a signed-out visitor');

        const mine = await (await go('/search/lists?q=AI%20startups&entity=company')).text();
        assert.match(mine, /value="AI startups"/, 'an example link fills the form');
        assert.match(mine, /href="\/search\/lists\/slst_01JAB2C3D4E5F6G7H8J9K0MNPQ">lantern makers in Lisbon</);
        assert.match(mine, /1 of 10/);

        const made = await go('/search/lists', { method: 'POST', form: { query: ' lantern makers in Lisbon ', entity: 'company', criteria: 'Based in Lisbon\nFounded in 2020 or later', columns: 'staff: How many people work there', count: '25' } });
        assert.strictEqual(made.status, 303);
        assert.strictEqual(made.headers.get('location'), `/search/lists/${ID}`);
        const [token, , , body] = calls.find((c) => c[1] === 'POST');
        assert.strictEqual(token, 'their-session', 'made with the person\'s own session');
        assert.deepStrictEqual(body, { query: 'lantern makers in Lisbon', entity: 'company', criteria: ['Based in Lisbon', 'Founded in 2020 or later'], enrichments: [{ name: 'staff', type: 'number', instructions: 'How many people work there' }], count: 25 });
        assert.strictEqual((await go('/search/lists', { method: 'POST', form: { query: 'x' }, site: 'cross-site' })).status, 403, 'a cross-site post is refused');
        await go('/search/lists', { method: 'POST', form: { query: 'lantern makers', criteria: 'Based in Lisbon', names: 'Alfama Lanterns https://alfama.example/\nTejo Light Works', count: '25' } });
        const own = calls.filter((c) => c[1] === 'POST').pop()[3];
        assert.deepStrictEqual([own.candidates, own.count], [[{ name: 'Alfama Lanterns', url: 'https://alfama.example/' }, 'Tejo Light Works'], undefined], 'their own names are checked instead of searched for');
        refuse = { status: 429, message: 'at most 5 lists a day without an Exchange key' };
        const busy = await go('/search/lists', { method: 'POST', form: { query: 'lantern makers in Porto' } });
        assert.strictEqual(busy.status, 429);
        const busyHtml = await busy.text();
        assert.match(busyHtml, /at most 5 lists a day/);
        assert.match(busyHtml, /value="lantern makers in Porto"/, 'what they typed stays');
        ok('the form becomes the list\'s ask on their own session; refusals keep the form and say why');

        const page = await (await go(`/search/lists/${ID}`)).text();
        assert.match(page, /Checking each one · 2 of 4 candidates checked/);
        assert.match(page, /data-state="busy"/, 'the mark at work while it builds');
        assert.match(page, /\/state'/, 'the page follows the build');
        assert.match(page, /<th scope="col">Based in Lisbon<\/th>/);
        assert.match(page, /<a href="https:\/\/alfama\.example\/"[^>]*>Alfama Lanterns<\/a>/);
        assert.match(page, /xl-ans--ok[^]*In Alfama\.[^]*<a href="https:\/\/alfama\.example\/"[^>]*>1<\/a>/, 'each answer with its reason and its sources');
        assert.match(page, /xl-ans--warn[^]*Not said\./);
        assert.match(page, />4</);
        assert.match(page, /=HYPERLINK\(&quot;x&quot;\)/, 'names are escaped');
        assert.match(page, /action="\/search\/lists\/slst_01JAB2C3D4E5F6G7H8J9K0MNPQ\/cancel"/, 'Stop while it builds');
        assert.ok(!/undefined|\[object Object\]/.test(page));
        const state = await (await go(`/search/lists/${ID}/state`)).json();
        assert.deepStrictEqual(state, { status: 'verifying', candidates: 4, verified: 2, matched: 1 });
        await go(`/search/lists/${ID}?rejected=1`);
        assert.ok(calls.some((c) => c[2] === `/v1/search/lists/${ID}?rejected=1`), 'the rejected on request');
        assert.strictEqual((await go('/search/lists/slst_nope')).status, 404);
        ok('a list\'s page: each one with its answers, reasons, sources and columns, following the build');

        const csvRes = await go(`/search/lists/${ID}.csv`);
        assert.match(csvRes.headers.get('content-type'), /text\/csv/);
        assert.match(csvRes.headers.get('content-disposition'), /attachment; filename="slst_/);
        const csv = (await csvRes.text()).trim().split('\n');
        assert.strictEqual(csv[0], 'name,url,status,Based in Lisbon,Founded in 2020 or later,staff,site,sources');
        assert.strictEqual(csv[1], 'Alfama Lanterns,https://alfama.example/,match,yes,yes,4,https://alfama.example/,https://alfama.example/');
        assert.ok(csv[2].startsWith('"\'=HYPERLINK(""x"")",'), 'a cell that would run as a formula is made text');
        ok('the CSV: each condition and column, and no formula runs when it is opened');

        const stop = await go(`/search/lists/${ID}/cancel`, { method: 'POST', form: {} });
        assert.strictEqual(stop.headers.get('location'), `/search/lists/${ID}`);
        const del = await go(`/search/lists/${ID}/delete`, { method: 'POST', form: {} });
        assert.strictEqual(del.headers.get('location'), '/search/lists');
        assert.ok(calls.some((c) => c[1] === 'POST' && c[2] === `/v1/search/lists/${ID}/cancel`) && calls.some((c) => c[1] === 'DELETE' && c[2] === `/v1/search/lists/${ID}`));
        ok('Stop and Delete reach AI');
    } finally { server.close(); }
    console.log(`search lists page: ${pass} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
