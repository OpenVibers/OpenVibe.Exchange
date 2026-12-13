'use strict';
/**
 * The owner console's Usage (12-10, UI note #453): a designed section instead of AI's JSON. People, projects and
 * services by name (Network, at most 30 lookups a page, kept 10 minutes, a failure leaves only that name out), token
 * counts shown while real tokens stay hidden, a missing cost never "$0", and everything from AI or Network escaped.
 */
const assert = require('assert');
const express = require('express');
const { createServer } = require('http');
const { createConsoleRoutes } = require('../server/http/console');
const { usageSection, money, who } = require('../server/views/console-usage');
const { consolePage, safe } = require('../server/views/console');
const { createConsoleNames } = require('../server/console-names');

const id = (prefix, n) => `${prefix}_01KKT9AC60ABCDEFGHJKMNP${String(n).padStart(3, '0')}`;   // 26 ULID characters
const ALEX = id('usr', 1), GONE = id('usr', 2), FLAKY = id('usr', 3), PROJECT = id('prj', 1);
const g = (key, requests, cost_usd, extra = {}) => ({ key, requests, tokens_in: requests * 1000, tokens_out: requests * 200, tokens_cached: requests * 300, cost_usd, ...extra });
const NOW = Date.UTC(2026, 11, 10, 15);
function report(over = {}) {
    return {
        total: { requests: 18022, tokens_in: 33160480, tokens_out: 5586820, tokens_cached: 11173640, cost_usd: 2.415198190420003 },
        truncated: false,
        byDay: [g('2026-12-10', 2810, 0.40818), g('2026-12-09', 4837, 0.49857), g('2026-12-08', 1532, 0.23333), g('2026-12-07', 2173, 0.3455), g('2026-12-06', 1110, 0.1881), g('2026-12-04', 5560, 0.74136)],
        byRequester: [g('service:live', 7012, 1.0412), g(`user:${ALEX}`, 3120, 0.4721), g(`project:${PROJECT}`, 1500, 0.2504), g(`user:${GONE}`, 140, 0.0187), g(`user:${FLAKY}`, 30, 0.0023), g('service:media-hub', 10, null)],
        byWorkflow: [g('live.rundown.summary', 6100, 0.9921), g('<img src=x onerror=alert(1)>', 5, 0.001)],
        byModel: [g('openai / gpt-5-nano', 5120, 0.6611), g('deepinfra / meta-llama/Llama-3.3-70B-Instruct', 7400, 1.1022), g('', 3, 0)],
        filters: { from: '2026-12-04', to: '2026-12-10', requester: '' },
        invalid_filters: [],
        ...over,
    };
}
const NAMES = { [`user:${ALEX}`]: { name: 'Alex', handle: 'alex' }, [`project:${PROJECT}`]: { name: 'Rundown bot' } };
/** What a person sees: no tags, no attribute values, no raw JSON fold. */
const visible = (html) => html.replace(/<details class="exc-fold exc-raw">[\s\S]*?<\/details>/g, '').replace(/<datalist[\s\S]*?<\/datalist>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const FULL_ID = /\b(usr|prj|app)_[0-9A-HJKMNP-TV-Z]{26}\b/;

const tests = [];
const check = (name, fn) => tests.push([name, fn]);

// ── safe(): counts pass, credentials stay hidden ──
check('token counts read as numbers in the JSON fold; real tokens stay hidden', () => {
    const counts = { tokens: 9, tokens_in: 5, tokens_out: 6, tokens_cached: 0, input_tokens: 1, output_tokens: 2, cached_tokens: 3, max_tokens: 4096, prompt_tokens: '12', inputTokens: 7, review_usage: { cached_read_tokens: 4, cache_write_tokens: null }, total: { tokens_in: 33160480 } };
    assert.deepStrictEqual(safe(counts), counts);
    assert.deepStrictEqual(safe({ byDay: [{ key: '2026-12-10', tokens_in: 1, tokens_out: 2 }] }), { byDay: [{ key: '2026-12-10', tokens_in: 1, tokens_out: 2 }] });
    const secrets = { token: 'ovt_abc', access_token: 'eyJ.a.b', session_token: 's', refresh_token: 'r', id_token: 'i', api_key: 'sk-1', apiKey: 'sk-2', client_secret: 'c', cookie: 'k', token_hash: 'h', max_tokens: 'sk-live-not-a-count', tokens: { access: 'sk-nested' } };
    const out = safe(secrets);
    for (const key of Object.keys(secrets)) assert.strictEqual(out[key], '[hidden]', `${key} stays hidden`);
});

// ── money ──
check('money: two decimals, two significant digits under $0.10, missing is never $0', () => {
    assert.strictEqual(money(2.415198190420003), '$2.42');
    assert.strictEqual(money(1234.5), '$1,234.50');
    assert.strictEqual(money(0.0023), '$0.0023');
    assert.strictEqual(money(0.00013), '$0.00013');
    assert.strictEqual(money(0.0911), '$0.091');
    assert.strictEqual(money(0.05), '$0.05');
    assert.strictEqual(money(0), '$0.00');
    for (const v of [null, undefined, '', 'n/a', NaN]) assert.strictEqual(money(v), null, `${String(v)} is not $0`);
});

check('who: services by name, people and projects by their names, unknown ones in words and a short id', () => {
    assert.deepStrictEqual(who('service:chat'), { kind: 'service', name: 'Chat', sub: 'Service' });
    assert.strictEqual(who('service:media-hub').name, 'Media Hub');
    assert.strictEqual(who('service:ai').name, 'AI');
    assert.deepStrictEqual(who(`user:${ALEX}`, NAMES), { kind: 'user', name: 'Alex', sub: '@alex' });
    assert.deepStrictEqual(who(`user:${GONE}`, NAMES), { kind: 'user', name: 'A person', sub: 'usr_01KK…' });
    assert.deepStrictEqual(who(`project:${PROJECT}`, NAMES), { kind: 'project', name: 'Rundown bot', sub: 'Project' });
    assert.deepStrictEqual(who(`app:${id('app', 4)}`), { kind: 'app', name: 'An app', sub: 'app_01KK…' });
});

// ── The section ──
check('the section: the range in words, the totals, a bar a day, who by name, workflows, models', () => {
    const html = usageSection({ ...report(), names: NAMES }, { now: NOW });
    const text = visible(html);
    assert.ok(text.includes('over 7 days, 4 Dec to 10 Dec 2026, for everyone'), text.slice(0, 300));
    for (const s of ['$2.42', '18,022', '33.2M', '5.59M', '11.2M', '$0.00013', 'Cost', 'Requests', 'Tokens in', 'Tokens out', 'Cached input', 'Per request']) assert.ok(text.includes(s), `stats show ${s}`);
    assert.ok(!text.includes('[hidden]'));
    // By day: every day of the week, a quiet one said plainly, bars scaled to the costliest day.
    assert.strictEqual((html.match(/class="exc-usage-day[ "]/g) || []).length, 7);
    assert.ok(text.includes('Sat 5 Dec No requests'));
    assert.ok(html.includes('--w:100.0%') && html.includes('--w:55.1%'), 'the busiest day fills its bar; 10 Dec is 55 % of it');
    assert.ok(/Thu 10 Dec \$0\.41 2,810 requests/.test(text));
    // Who: names, not ids; each row opens that requester with the range kept.
    for (const s of ['Live', 'Alex', '@alex', 'Rundown bot', 'Project', 'A person', 'usr_01KK…', 'Media Hub']) assert.ok(text.includes(s), `who shows ${s}`);
    assert.ok(!FULL_ID.test(text), `no full id on the page: ${(text.match(FULL_ID) || [])[0]}`);
    assert.ok(html.includes(`href="/console/usage?from=2026-12-04&amp;to=2026-12-10&amp;requester=user%3A${ALEX}"`));
    assert.ok(html.includes('href="/console/usage?from=2026-12-04&amp;to=2026-12-10&amp;requester=service%3Alive"'));
    assert.ok(text.includes('3 people, 1 project, 2 services'));
    assert.ok(html.includes('aria-label="43% of the cost"'), 'the share meter says its share');
    // The missing cost of a requester is left out, never "$0".
    const at = html.indexOf('<b>Media Hub</b>');
    const media = html.slice(at, html.indexOf('</li>', at));
    assert.ok(!/\$0(\.00)?\b/.test(media) && media.includes('<span class="exc-usage-cost"></span>'), media);
    // Workflows and models, each its own table; a model with its maker's mark.
    assert.ok(html.includes('By workflow') && html.includes('live.rundown.summary'));
    assert.ok(html.includes('By provider and model') && html.includes('ov-aim--openai') && text.includes('gpt-5-nano openai'));
    assert.ok(text.includes('No provider recorded'));
    // The filters: dates, who, quick ranges from today (UTC).
    assert.ok(html.includes('action="/console/usage"') && html.includes('name="from" value="2026-12-04"') && html.includes('name="to" value="2026-12-10"') && html.includes('name="requester"'));
    assert.ok(html.includes('href="/console/usage?from=2026-12-10&amp;to=2026-12-10">Today'));
    assert.ok(html.includes('href="/console/usage?from=2026-12-04&amp;to=2026-12-10" aria-current="true">Last 7 days'));
    assert.ok(html.includes('href="/console/usage?from=2026-11-11&amp;to=2026-12-10">Last 30 days'));
});

check('a requester filter is named in the sentence, kept by the quick ranges, and can be cleared', () => {
    const data = report({ filters: { from: '2026-12-04', to: '2026-12-10', requester: `user:${ALEX}` }, byRequester: [g(`user:${ALEX}`, 3120, 0.4721)] });
    const html = usageSection({ ...data, names: NAMES }, { now: NOW });
    assert.ok(visible(html).includes('for Alex (@alex) only'));
    assert.ok(html.includes(`href="/console/usage?from=2026-12-10&amp;to=2026-12-10&amp;requester=user%3A${ALEX}">Today`));
    assert.ok(html.includes(`<input type="hidden" name="requester" value="user:${ALEX}">`) && !html.includes('list="exc-usage-who-list"'), 'the chosen person rides along hidden, shown by name');
    assert.ok(html.includes('href="/console/usage?from=2026-12-04&amp;to=2026-12-10" aria-label="Show everyone"'), 'a way back to everyone');
    assert.ok(!FULL_ID.test(visible(html)));
    const bare = usageSection(report({ filters: { from: '2026-12-10', to: '2026-12-10', requester: 'chat' }, byRequester: [g('service:chat', 5, 0.01)] }), { now: NOW });
    assert.ok(visible(bare).includes('on Thursday 10 Dec 2026, for Chat only'), visible(bare).slice(0, 200));
    const unknown = usageSection(report({ filters: { from: '2026-12-04', to: '2026-12-10', requester: `user:${GONE}` }, byRequester: [] }), { now: NOW });
    assert.ok(visible(unknown).includes('for a person (usr_01KK…) only'));
});

check('notes: a cut-off report, filters AI ignored, an empty range, no report at all', () => {
    const cut = visible(usageSection(report({ truncated: true }), { now: NOW }));
    assert.ok(cut.includes('Narrow the range'));
    const bad = visible(usageSection(report({ filters: { from: 'nope', to: '2026-12-10', requester: 'NOT ok' }, invalid_filters: ['from', 'requester'] }), { now: NOW }));
    assert.ok(bad.includes('The From date “nope” was not understood, so the range has no first day.'), bad);
    assert.ok(bad.includes('The Who field “NOT ok” was not understood, so this shows everyone.'));
    assert.ok(bad.includes('up to 10 Dec 2026, for everyone'));
    const empty = visible(usageSection(report({ total: { requests: 0, tokens_in: 0, tokens_out: 0, tokens_cached: 0, cost_usd: 0 }, byDay: [], byRequester: [], byWorkflow: [], byModel: [] }), { now: NOW }));
    assert.ok(empty.includes('No AI use over 7 days, 4 Dec to 10 Dec 2026. Try a longer range.'), empty);
    assert.ok(!empty.includes('By day'));
    const none = visible(usageSection({ providers: [] }, { now: NOW }));
    assert.ok(none.includes('AI sent no usage report.'));
    const unpriced = visible(usageSection(report({ total: { requests: 5, tokens_in: 1, tokens_out: 1, tokens_cached: 0, cost_usd: null } }), { now: NOW }));
    assert.ok(!unpriced.includes('Cost $') && !unpriced.includes('Per request'), 'no cost, no "$0" and no per-request price');
});

check('everything from AI and Network is escaped', () => {
    const names = { [`user:${ALEX}`]: { name: '<script>alert(1)</script>', handle: 'a"b' } };
    const html = usageSection(report({ filters: { from: '2026-12-04', to: '"><b>x', requester: '' }, invalid_filters: ['to'], byModel: [g('<i>evil</i> / <b>m</b>', 1, 0.1)] }), { now: NOW });
    const named = usageSection({ ...report(), names }, { now: NOW });
    assert.ok(!html.includes('<img src=x') && html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(!html.includes('<i>evil</i>') && !html.includes('<b>m</b>') && !html.includes('"><b>x'));
    assert.ok(!named.includes('<script>alert(1)</script>') && named.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && named.includes('@a&quot;b'));
});

check('a section too big for the page links its JSON instead of carrying it (12-13: ~11 MB on Providers and Models)', () => {
    const { INLINE_JSON_MAX } = require('../server/views/console');
    const big = { providers: Array.from({ length: 3000 }, (_, i) => ({ key: `p${i}`, name: `Provider ${i}`, notes: 'x'.repeat(40) })) };
    const html = consolePage({ section: 'providers', data: big });
    assert.ok(!html.includes('&quot;Provider 2999&quot;'), 'the data is not in the page');
    assert.ok(html.includes('href="/console/data/providers">open it on its own</a>'), 'a link to it instead');
    assert.ok(!html.includes('&quot;notes&quot;'), 'no part of the JSON is in the page');
    void INLINE_JSON_MAX;
    const small = consolePage({ section: 'overview', data: { ok: true } });
    assert.ok(small.includes('&quot;ok&quot;: true'), 'small data stays inline');
});

check('the console page draws the section with the JSON fold below, counts readable', () => {
    const html = consolePage({ section: 'usage', data: { ...report(), names: NAMES } });
    assert.ok(html.includes('ex-console-panel--designed') && html.includes('<h2>Usage</h2>'));
    assert.ok(html.indexOf('By provider and model') < html.indexOf('exc-fold exc-raw'), 'the raw JSON folds away below the section');
    assert.ok(html.includes('&quot;tokens_in&quot;: 33160480') && !html.includes('[hidden]'));
});

// ── Names from Network ──
function fakeNetwork({ hang = false } = {}) {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
        calls.push({ url, auth: init.headers && init.headers.Authorization });
        const u = new URL(url);
        assert.strictEqual(u.origin, 'https://network.test', 'Network reads go to config.networkUrl');
        if (u.pathname === '/api/v1/projects') {
            assert.strictEqual(u.search, '?all=1');
            if (init.headers.Authorization !== 'Bearer owner-network-token') return new Response('{}', { status: 401 });
            return new Response(JSON.stringify({ projects: [{ id: PROJECT, name: 'Rundown bot', owner: { type: 'user', id: ALEX } }] }), { status: 200 });
        }
        const m = /^\/api\/users\/([^/]+)\/card$/.exec(u.pathname);
        const subject = m && decodeURIComponent(m[1]);
        if (subject === ALEX) return new Response(JSON.stringify({ ok: true, user: { username: 'alex', display_name: 'Alex', avatar_url: null } }), { status: 200 });
        if (subject === FLAKY) {
            if (hang) return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
            throw new Error('ECONNRESET');
        }
        if (subject && subject.startsWith('usr_01KKT9AC60ABCDEFGHJKMNP9')) return new Response(JSON.stringify({ ok: true, user: { username: `p${subject.slice(-2)}` } }), { status: 200 });
        return new Response(JSON.stringify({ error: 'User not found' }), { status: 404 });
    };
    return { calls, fetchImpl };
}

check('names: a slow Network lookup is cut at its timeout and leaves only that name out', async () => {
    const net = fakeNetwork({ hang: true });
    const names = createConsoleNames({ config: { networkUrl: 'https://network.test' }, fetchImpl: net.fetchImpl, log: { warn() {} }, timeoutMs: 50 });
    const t0 = Date.now();
    const out = await names.resolve([`user:${ALEX}`, `user:${FLAKY}`, `project:${PROJECT}`, 'service:chat'], { token: 'owner-network-token', subject: ALEX });
    assert.ok(Date.now() - t0 < 1000, 'the hung lookup did not hold the page');
    assert.deepStrictEqual(out, { [`user:${ALEX}`]: { name: 'Alex', handle: 'alex' }, [`project:${PROJECT}`]: { name: 'Rundown bot' } });
});

check('names: without networkUrl nothing is fetched; without the owner\'s token projects are not asked for', async () => {
    const net = fakeNetwork();
    const off = createConsoleNames({ config: {}, fetchImpl: net.fetchImpl });
    assert.deepStrictEqual(await off.resolve([`user:${ALEX}`, `project:${PROJECT}`], { token: 't' }), {});
    assert.strictEqual(net.calls.length, 0);
    const on = createConsoleNames({ config: { networkUrl: 'https://network.test' }, fetchImpl: net.fetchImpl });
    assert.deepStrictEqual(await on.resolve([`project:${PROJECT}`, 'user:not-a-subject', `user:${ALEX}/../x`], {}), {});
    assert.strictEqual(net.calls.length, 0, 'no token, no project read; a malformed subject is never fetched');
});

check('the route: names resolved through the injected fetch, at most 30 a page, kept 10 minutes, a failure never breaks it', async () => {
    const net = fakeNetwork();
    const aiCalls = [];
    let data = report();
    const app = express();
    app.use((req, _res, next) => { req.viewer = { kind: 'user', subject: ALEX, role: 'owner', token: 'owner-network-token', displayName: 'Alex' }; next(); });
    app.use(createConsoleRoutes({
        config: { baseUrl: 'https://openvibe.exchange', networkUrl: 'https://network.test' },
        ai: { async adminRequest(path) { aiCalls.push(path); return JSON.parse(JSON.stringify(data)); } },
        fetchImpl: net.fetchImpl, log: { warn() {} },
    }));
    const server = createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        const res = await fetch(`${base}/console/usage?from=2026-12-04&to=2026-12-10`);
        const html = await res.text();
        assert.strictEqual(res.status, 200, html);
        assert.deepStrictEqual(aiCalls, ['/api/v1/admin/console/usage?from=2026-12-04&to=2026-12-10'], 'the query passes through to AI');
        assert.ok(/<link rel="stylesheet" href="\/css\/console-ai\.css\?v=[0-9a-f]{10}">/.test(html), 'the designed stylesheet, content-hashed');
        const text = visible(html);
        for (const s of ['Alex', '@alex', 'Rundown bot', 'A person', 'Live']) assert.ok(text.includes(s), `the page names ${s}`);
        assert.ok(!FULL_ID.test(text), 'no full id on the page');
        const cards = (list) => list.filter((c) => c.url.includes('/card'));
        assert.deepStrictEqual(cards(net.calls).map((c) => c.url).sort(), [ALEX, GONE, FLAKY].map((s) => `https://network.test/api/users/${s}/card`).sort());
        assert.ok(cards(net.calls).every((c) => !c.auth), 'a public card is read without the owner\'s token');
        assert.deepStrictEqual(net.calls.filter((c) => c.url.includes('/projects')).map((c) => c.auth), ['Bearer owner-network-token']);
        // Again: what answered is kept (a name, or "no such person"); the failed one is asked again.
        net.calls.length = 0;
        assert.strictEqual((await fetch(`${base}/console/usage?from=2026-12-04&to=2026-12-10`)).status, 200);
        assert.deepStrictEqual(net.calls.map((c) => c.url), [`https://network.test/api/users/${FLAKY}/card`]);
        // Forty people: thirty lookups, the rest read "A person".
        data = report({ byRequester: Array.from({ length: 40 }, (_, i) => g(`user:usr_01KKT9AC60ABCDEFGHJKMNP9${String(i).padStart(2, '0')}`, 40 - i, 0.01)) });
        net.calls.length = 0;
        const many = await fetch(`${base}/console/usage`);
        const manyHtml = await many.text();
        assert.strictEqual(many.status, 200);
        assert.strictEqual(net.calls.length, 30, 'at most 30 lookups a page');
        assert.ok(visible(manyHtml).includes('@p00') && visible(manyHtml).includes('A person'), 'the first thirty by cost get their names');
        // A Network that throws on everything still gives the page.
        net.calls.length = 0;
        data = report({ byRequester: [g(`user:${FLAKY}`, 3, 0.01)] });
        const flaky = await fetch(`${base}/console/usage`);
        assert.strictEqual(flaky.status, 200);
        assert.ok(visible(await flaky.text()).includes('A person usr_01KK…'));
    } finally { server.close(); }
});

check('the route: no networkUrl (every test config), no Network reads', async () => {
    const net = fakeNetwork();
    const app = express();
    app.use((req, _res, next) => { req.viewer = { kind: 'user', subject: ALEX, role: 'owner', token: 'owner-network-token' }; next(); });
    app.use(createConsoleRoutes({ config: { baseUrl: 'https://openvibe.exchange' }, ai: { async adminRequest() { return report(); } }, fetchImpl: net.fetchImpl }));
    const server = createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/console/usage`);
        assert.strictEqual(res.status, 200);
        assert.ok(visible(await res.text()).includes('A person usr_01KK…'));
        assert.strictEqual(net.calls.length, 0);
    } finally { server.close(); }
});

(async () => {
    // AbortSignal.timeout's timer does not hold the process open; a server would, so this stands in for it.
    const alive = setInterval(() => {}, 1000);
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`ok - ${name}`); } catch (err) { failed += 1; console.error(`not ok - ${name}\n${err && err.stack}`); }
    }
    clearInterval(alive);
    if (failed) { console.error(`${failed} of ${tests.length} failed`); process.exit(1); }
    console.log(`console-usage: ${tests.length} passed`);
})();
