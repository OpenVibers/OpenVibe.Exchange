'use strict';
// Find on the search page (server/http/find.js): Shared's find box posts to /search/find, which calls exchange.find
// (openvibe-sdk/exchange, the real client) with the person's session. OpenVibe.AI is a stub fetch here: no network.
// Off by default; signed in and same-site only; only the box's own fields go on; one find at a time per person; a
// person leaving or the time limit hangs up on AI; an error is never an empty answer.
const assert = require('node:assert/strict');
const express = require('express');
const { load } = require('../server/config');
const { createFindRoutes, findInput, findHead } = require('../server/http/find');
const views = require('../server/views/search');
const { createFindFake } = require('openvibe-sdk/find');

const BASE = 'https://openvibe.exchange';
const AI = 'https://ai.example';
const person = { kind: 'user', subject: 'usr_01JFINDTESTPERSON0000000001', token: 'session-token-a' };

function app({ enabled = true, timeoutMs = 5000, upstream }) {
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return upstream(url, init); };
    const a = express();
    a.use((req, _res, next) => { req.viewer = req.get('x-test-signed-out') ? null : { ...person, ...(req.get('x-test-subject') ? { subject: req.get('x-test-subject') } : {}) }; next(); });
    a.use(createFindRoutes({ config: { baseUrl: BASE, find: { enabled, url: AI, timeoutMs } }, fetchImpl }));
    a.use((_req, res) => res.status(418).end());
    a.use((err, _req, res, _next) => res.status(err.status || 500).end());   // a body cut off or too large: the app's own handler
    return { app: a, calls };
}
async function listen(a) {
    const server = await new Promise((r) => { const s = a.listen(0, '127.0.0.1', () => r(s)); });
    return { server, url: `http://127.0.0.1:${server.address().port}/search/find` };
}
const post = (url, body, { headers = {}, signal } = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', ...headers }, body: JSON.stringify(body), signal: signal || AbortSignal.timeout(4000) });
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const waitFor = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(ok()); };

(async () => {
    const answer = await createFindFake().find({ q: 'sonic timberland boot', profile: 'shoe_release' });

    // Off by default: no switch in the environment, no box on the page, and the route answers 404 without calling AI.
    const config = load({ NODE_ENV: 'test' });
    assert.equal(config.find.enabled, false);
    assert.equal(findHead(config), '');
    assert.equal(load({ NODE_ENV: 'test', EXCHANGE_FIND_ENABLED: 'true' }).find.enabled, true);
    assert.equal(load({ NODE_ENV: 'test', OV_AI_URL: 'https://ai.example/' }).find.url, 'https://ai.example');
    assert.doesNotMatch(views.searchPage({ engines: [], query: {} }), /data-ov-find/);
    const page = views.searchPage({ find: '/search/find', engines: [], query: {} });
    assert.match(page, /<div data-ov-find data-endpoint="\/search\/find"><\/div>/);
    assert.match(findHead({ find: { enabled: true } }), /ov-find\.js/);
    {
        const off = app({ enabled: false, upstream: async () => json(200, answer) });
        const { server, url } = await listen(off.app);
        try {
            const r = await post(url, { q: 'sonic timberland boot' });
            assert.equal(r.status, 404);
            assert.equal(off.calls.length, 0);
        } finally { server.close(); }
    }
    console.log('  ✓ off by default: no box, the route answers 404, AI is never called');

    // Only the box's own fields; the request carries the person's session and Exchange's Origin, once.
    assert.deepEqual(findInput({ q: 'boot', profile: 'shoe_release', max_things: 10, sources: 10, depth: 'deep', max_cost_usd: 99, image: { url: 'https://x.example/a.jpg' } }), { q: 'boot', profile: 'shoe_release' });
    assert.equal(findInput({ q: '   ', image: { data_url: 'data:text/html;base64,PGI+' } }), null);
    assert.deepEqual(findInput({ image: { data_url: 'data:image/png;base64,iVBO' }, profile: 'Bad Profile' }), { image: { data_url: 'data:image/png;base64,iVBO' } });
    {
        const on = app({ upstream: async () => json(200, answer) });
        const { server, url } = await listen(on.app);
        try {
            const r = await post(url, { q: 'sonic timberland boot', profile: 'shoe_release', depth: 'deep', max_things: 10 });
            assert.equal(r.status, 200);
            assert.match(r.headers.get('cache-control'), /no-store/);
            assert.equal((await r.json()).things[0].name, answer.things[0].name);
            assert.equal(on.calls.length, 1);
            assert.equal(on.calls[0].url, `${AI}/v1/find`);
            assert.deepEqual(on.calls[0].body, { q: 'sonic timberland boot', profile: 'shoe_release' });
            assert.equal(on.calls[0].init.headers.Authorization, 'Bearer session-token-a');
            assert.equal(on.calls[0].init.headers.Origin, BASE);

            // Signed out, another site, or nothing to find: refused before AI is called.
            assert.equal((await post(url, { q: 'boot' }, { headers: { 'x-test-signed-out': '1' } })).status, 401);
            assert.equal((await post(url, { q: 'boot' }, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
            assert.equal((await post(url, { profile: 'deal' })).status, 400);
            assert.equal(on.calls.length, 1);
        } finally { server.close(); }
    }
    console.log('  ✓ signed in and same-site: only url, q, photo and profile go to exchange.find, with the session and Origin');

    // An error is an error: a 500, a body that is no answer, a refusal. Never 200 with nothing found; never retried.
    for (const [upstream, status] of [[() => json(500, { error: 'boom' }), 502], [() => json(200, { things: [] }), 502], [() => json(503, { error: 'busy' }), 502], [() => json(429, { error: 'slow down' }), 429], [() => json(401, { error: 'token.wrong_audience' }), 401], [() => json(402, { error: 'allowance' }), 402], [async () => { throw new Error('ECONNREFUSED'); }, 502]]) {
        const bad = app({ upstream });
        const { server, url } = await listen(bad.app);
        try {
            const r = await post(url, { q: 'boot' });
            assert.equal(r.status, status, `upstream ${status}`);
            assert.ok(!Array.isArray((await r.json()).things));
            assert.equal(bad.calls.length, 1, 'a find is never sent twice');
        } finally { server.close(); }
    }
    console.log('  ✓ a failed or unreadable find is a failure, sent once, never "nothing found"');

    // Two at once for one person: the second is refused and AI hears one; another person is not held up.
    {
        let release;
        const held = new Promise((r) => { release = r; });
        const two = app({ upstream: async () => { await held; return json(200, answer); } });
        const { server, url } = await listen(two.app);
        try {
            const first = post(url, { q: 'boot' });
            await waitFor(() => two.calls.length === 1);
            const second = await post(url, { q: 'boot' });
            assert.equal(second.status, 429);
            const other = post(url, { q: 'boot' }, { headers: { 'x-test-subject': 'usr_01JFINDTESTPERSON0000000002' } });
            await waitFor(() => two.calls.length === 2);
            release();
            assert.equal((await first).status, 200);
            assert.equal((await other).status, 200);
            assert.equal((await post(url, { q: 'boot' })).status, 200, 'the next find runs once the first has answered');
            assert.equal(two.calls.length, 3);
        } finally { server.close(); }
    }
    console.log('  ✓ one find at a time per person: a second click is refused and charged nothing');

    // Late: the person leaves (Stop), or the time limit passes. Either way AI is hung up on, so it stops and charges what ran.
    {
        let upstreamSignal = null;
        // The time limit is far off here, so only the person leaving can hang up on AI.
        const late = app({ timeoutMs: 58000, upstream: (_u, init) => upstreamSignal ? json(200, answer) : new Promise((_r, reject) => { upstreamSignal = init.signal; init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))); }) });
        const { server, url } = await listen(late.app);
        try {
            const stop = new AbortController();
            const gone = post(url, { q: 'boot' }, { signal: stop.signal }).catch((e) => e);
            await waitFor(() => upstreamSignal);
            stop.abort();
            assert.equal((await gone).name, 'AbortError');
            await waitFor(() => upstreamSignal.aborted);
            assert.equal((await post(url, { q: 'boot' })).status, 200, 'the person who left can find again');
        } finally { server.close(); }
    }
    {
        let upstreamSignal = null;
        const slow = app({ timeoutMs: 150, upstream: (_u, init) => new Promise((resolve) => { upstreamSignal = init.signal; init.signal.addEventListener('abort', () => setTimeout(() => resolve(json(200, answer)), 20)); }) });
        const { server, url } = await listen(slow.app);
        try {
            const r = await post(url, { q: 'boot' });
            assert.equal(r.status, 504, 'an answer after the time limit is not shown as an answer');
            assert.ok(upstreamSignal.aborted);
        } finally { server.close(); }
    }
    {
        // Left while the photo was still being sent: nothing reaches AI.
        const half = app({ upstream: async () => json(200, answer) });
        const { server } = await listen(half.app);
        try {
            const sock = require('node:net').connect(server.address().port, '127.0.0.1');
            await new Promise((r) => sock.once('connect', r));
            sock.write('POST /search/find HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 400000\r\n\r\n{"image":{"data_url":"data:image/png;base64,' + 'A'.repeat(200000));
            await new Promise((r) => setTimeout(r, 100));
            sock.destroy();
            await new Promise((r) => setTimeout(r, 200));
            assert.equal(half.calls.length, 0);
        } finally { server.close(); }
    }
    console.log('  ✓ leaving or the time limit hangs up on AI; a late answer is a 504, not a result');
})().catch((err) => { console.error(err); process.exitCode = 1; });
