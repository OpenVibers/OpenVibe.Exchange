'use strict';
// Exchange's search page on search v2 (AI #669; the owner, 11-20: compete with Linkup: depth you can set, several
// searches at once, deduplicated, sourced answers; powerful and still minimal). A web search is one v2 call carrying the
// page's choices; the merged list says which engines found each result, the answer links its numbered sources, and the
// code card is the same search in three lines.
const assert = require('assert');
const { runSearch, v2Body } = require('../server/http/search');
const views = require('../server/views/search');

(async () => {
    let pass = 0;
    const ok = (m) => { pass++; console.log(`  ✓ ${m}`); };

    const b = v2Body({ q: 'lantern makers', depth: 'standard', answer: 'true', more: 'azulejo Porto\n\nLisbon tiles\n', include: 'https://www.Example.com/x, bad site, docs.example.org', exclude: 'pinterest.com', from: '2026-01-01', engine: 'brave' }, { safe_search: 'strict' });
    assert.deepStrictEqual(b, { q: 'lantern makers', depth: 'standard', limit: 10, output: 'answer', queries: ['azulejo Porto', 'Lisbon tiles'], include_domains: ['example.com', 'docs.example.org'], exclude_domains: ['pinterest.com'], from: '2026-01-01', engines: ['brave'], safe_search: 'strict' });
    assert.deepStrictEqual(v2Body({ q: 'x', depth: 'bottomless' }, {}), { q: 'x', depth: 'fast', limit: 10 }, 'fast by default, nothing else unless chosen');
    ok('the form becomes one v2 request: depth, the answer, more searches, sites in and out, a date, a named engine');

    const calls = [];
    const v2 = { results: [{ title: 'Lantern makers in Lisbon', url: 'https://example.org/lisbon', snippet: 's', engines: ['brave', 'serper'], engine: 'brave', excerpt: 'Five lantern makers open their workshops' }], answer: { text: 'Five makers open this winter [1].', citations: [{ n: 1, title: 'Lantern makers in Lisbon', url: 'https://example.org/lisbon' }] }, queries: { asked: ['lantern makers'], variants: ['Lisbon lantern workshops'], follow_ups: [] }, receipt: { engine: 'multi', depth: 'standard', cost_usd: 0.012, time_ms: 4200, engines: ['brave', 'serper'], duplicates_removed: 3, calls: [{ engine: 'brave', query: 'lantern makers', status: 'ok', results: 3, cost_usd: 0.005, time_ms: 600 }], steps: [{ step: 'answer', status: 'ok', model: 'deepseek/deepseek-chat', cost_usd: 0.002 }] } };
    const ai = { meRequest: async (token, path, opts) => { calls.push({ path, body: opts.body, timeoutMs: opts.timeoutMs }); return v2; } };
    const out = await runSearch({ ai, token: 't', body: { q: 'lantern makers', depth: 'deep', answer: 'true', max_cost_usd: '0.05' }, kind: 'web', engines: [], timeoutMs: 15000 });
    assert.strictEqual(calls.length, 1, 'one call, not one per engine');
    assert.strictEqual(calls[0].path, '/v1/search');
    assert.strictEqual(calls[0].body.depth, 'deep');
    assert.strictEqual(calls[0].body.max_cost_usd, 0.05, 'the cap goes with it');
    assert.ok(calls[0].timeoutMs >= 55000, 'a deep search is waited for');
    assert.strictEqual(out.multi, v2);
    assert.strictEqual(out.spent, 0.012);
    const compare = await runSearch({ ai: { meRequest: async (t, p, o) => { calls.push({ path: p, body: o.body }); return { results: [], receipt: { engine: o.body.engine, cost_usd: 0 } }; } }, token: 't', body: { q: 'x', mode: 'compare', first: 'brave', second: 'serper' }, kind: 'web', engines: [{ id: 'brave', kinds: ['web'] }, { id: 'serper', kinds: ['web'] }] });
    assert.strictEqual(compare.multi, undefined, 'Compare stays engine by engine');
    assert.deepStrictEqual(calls.slice(-2).map((c) => c.body.engine), ['brave', 'serper']);
    const failing = await runSearch({ ai: { meRequest: async () => { throw Object.assign(new Error('x'), { status: 429 }); } }, token: 't', body: { q: 'x' }, kind: 'web', engines: [] });
    assert.match(failing.note, /Too many searches/, 'a refusal is said in words');
    ok('a web search is one v2 call with the cap and a wait long enough for its depth; Compare is unchanged; a refusal is words');

    const html = views.multiResults(v2, [{ id: 'brave' }, { id: 'serper' }]);
    assert.match(html, /<a class="xs-cite" href="#xs-r1">\[1\]<\/a>/, 'the answer links its sources');
    assert.match(html, /id="xs-r1"/);
    assert.match(html, /<blockquote class="xs-excerpt">Five lantern makers open their workshops<\/blockquote>/, 'the passage read from the page');
    assert.match(html, /<em>agree<\/em>/, 'two engines found it');
    assert.match(html, /3 duplicates folded/);
    assert.match(html, /Also searched<\/span><em>Lisbon lantern workshops<\/em>/);
    assert.match(html, /Every call, read and step/);
    assert.ok(!/<script/i.test(views.multiResults({ ...v2, results: [{ ...v2.results[0], title: '<script>alert(1)</script>' }] }, [])), 'titles are text');
    ok('the merged list: the answer with linked sources, the passage, which engines agree, what was folded, every call');

    const page = views.searchPage({ engines: [{ id: 'brave', kinds: ['web'] }], query: { q: 'lanterns', kind: 'web', depth: 'standard', answer: true }, multi: v2, apiBase: 'https://api.openvibe.exchange' });
    assert.match(page, /name="depth" value="standard" checked/);
    assert.match(page, /name="answer" value="true" role="switch" checked/);
    assert.match(page, /name="more"/);
    assert.match(page, /name="include"/);
    assert.match(page, /Use it in code/);
    assert.match(page, /curl https:\/\/api\.openvibe\.exchange\/v1\/search/);
    assert.match(page, /&quot;depth&quot;:&quot;standard&quot;,&quot;output&quot;:&quot;answer&quot;/, 'the code is the search on the page');
    const pictures = views.searchPage({ engines: [], query: { kind: 'images' } });
    assert.ok(!/name="depth"/.test(pictures) && !/Use it in code/.test(pictures), 'pictures keep their own controls');
    ok('the page: how deep and the answer switch in view, more searches and sites in the fold, the same search as code');

    // Streamed (plan AD.34 item 4): the page fills in as the search goes, each step HTML from the same views.
    const { streamSearch } = require('../server/http/search');
    const sent = [];
    let asked = null;
    const streamingAi = { meStream: async (token, path, opts) => {
        asked = { token, path, body: opts.body, timeoutMs: opts.timeoutMs };
        const r1 = { ...v2.results[0], excerpt: undefined };
        opts.onEvent('results', { stage: 'first', results: [r1], queries: { asked: ['lantern makers'] } });
        opts.onEvent('results', { stage: 'merged', results: [r1, { title: 'Second', url: 'https://second.example/x', snippet: 's2', engines: ['brave'], engine: 'brave' }], queries: { asked: ['lantern makers'], variants: ['Lisbon lantern workshops'] } });
        opts.onEvent('results', { stage: 'read', results: v2.results });
        opts.onEvent('answer', { answer: v2.answer });
        opts.onEvent('done', v2);
    } };
    await streamSearch({ ai: streamingAi, token: 'person-token', body: { q: 'lantern makers', depth: 'standard', answer: 'true', max_cost_usd: '0.05' }, engines: [{ id: 'brave' }], apiBase: 'https://api.openvibe.exchange', dive: null, write: (event, data) => sent.push([event, data]) });
    assert.deepStrictEqual(asked && [asked.token, asked.path, asked.body.stream, asked.body.depth, asked.body.output, asked.body.max_cost_usd], ['person-token', '/v1/search', true, 'standard', 'answer', 0.05]);
    assert.ok(asked.timeoutMs >= 45000, 'a standard search is waited for');
    assert.deepStrictEqual(sent.map(([e]) => e), ['html', 'html', 'html', 'html', 'html', 'done']);
    assert.match(sent[0][1].live, /searching several engines at once/, 'something is on the page before any engine answers');
    assert.match(sent[0][1].live, /xs-answer is-pending/, "the answer's place is kept");
    assert.match(sent[0][1].code, /curl https:\/\/api\.openvibe\.exchange\/v1\/search/, 'the code card follows the new question');
    assert.match(sent[1][1].live, /1 results so far · searching the question from other angles/);
    assert.match(sent[2][1].live, /2 results so far · reading the top pages/);
    assert.match(sent[3][1].live, /writing the answer/);
    assert.match(sent[3][1].live, /<blockquote class="xs-excerpt">/, 'the passages arrive before the answer');
    assert.match(sent[4][1].live, /<a class="xs-cite" href="#xs-r1">\[1\]<\/a>/);
    assert.ok(!/is-pending/.test(sent[4][1].live), 'the answer replaced its place');
    assert.match(sent[5][1].live, /3 duplicates folded/, 'the end has the whole receipt');
    assert.strictEqual(sent[5][1].spent, 0.012);
    const failed = [];
    await streamSearch({ ai: { meStream: async (t, p, o) => { o.onEvent('results', { stage: 'merged', results: v2.results }); o.onEvent('error', { status: 503, detail: 'No engine answered this search' }); } }, token: 't', body: { q: 'x' }, engines: [], apiBase: null, dive: null, write: (event, data) => failed.push([event, data]) });
    assert.strictEqual(failed[failed.length - 1][0], 'failed');
    assert.match(failed[failed.length - 1][1].live, /No engine answered this search/);
    assert.match(failed[failed.length - 1][1].live, /Lantern makers in Lisbon/, 'what was found is kept');
    const refused = [];
    await streamSearch({ ai: { meStream: async () => { throw Object.assign(new Error('x'), { status: 429 }); } }, token: 't', body: { q: 'x' }, engines: [], apiBase: null, dive: null, write: (event, data) => refused.push([event, data]) });
    assert.match(refused[refused.length - 1][1].live, /Too many searches/);
    const streamedPage = views.searchPage({ engines: [], query: { q: 'lanterns', kind: 'web' } });
    assert.match(streamedPage, /<div id="xs-live">/);
    assert.match(streamedPage, /<div id="xs-code">/);
    assert.match(streamedPage, /data-stream="\/search\/stream"/);
    assert.match(streamedPage, /search-stream[^"]*\.js/);
    ok('streamed: something at once, results as the engines answer, the passages, the answer in its kept place, the receipt; failures in words');

    // Stopping early and spending less (the owner, 11-21): the search's id reaches the page for its Stop, a stopped
    // search says so with what it cost, and the page's free-only switch and time limit go to AI as free_only and
    // max_time_ms; the page leaving stops the search on AI (the signal).
    const stopSent = [];
    let stopAsked = null;
    const stoppingAi = { meStream: async (token, path, opts) => {
        stopAsked = { body: opts.body, signal: opts.signal };
        opts.onEvent('started', { id: 'srch_abcdefgh123' });
        opts.onEvent('results', { stage: 'merged', results: v2.results });
        opts.onEvent('done', { ...v2, receipt: { ...v2.receipt, stopped: 'stopped', cost_usd: 0.0021 } });
    } };
    const leaving = new AbortController();
    await streamSearch({ ai: stoppingAi, token: 't', body: { q: 'lantern makers', depth: 'standard', free_only: 'true', time_limit: '15' }, engines: [], apiBase: null, dive: null, write: (event, data) => stopSent.push([event, data]), signal: leaving.signal });
    assert.strictEqual(stopAsked.body.free_only, true);
    assert.strictEqual(stopAsked.body.max_time_ms, 15000);
    assert.strictEqual(stopAsked.signal, leaving.signal, 'the page leaving stops the search on AI');
    assert.deepStrictEqual(stopSent.find(([e]) => e === 'started'), ['started', { id: 'srch_abcdefgh123' }]);
    const stoppedEnd = stopSent[stopSent.length - 1];
    assert.strictEqual(stoppedEnd[0], 'done');
    assert.match(stoppedEnd[1].live, /Stopped early: these are the results so far, and only what ran was charged\./);
    assert.ok(!/did not give an answer/.test(stoppedEnd[1].live), 'a stopped search is not said to have found no answer');
    await streamSearch({ ai: stoppingAi, token: 't', body: { q: 'x', time_limit: '7', free_only: 'no' }, engines: [], apiBase: null, dive: null, write: () => {} });
    assert.ok(!('max_time_ms' in stopAsked.body) && !('free_only' in stopAsked.body), 'only the offered limits, only a real yes');
    const saver = views.searchPage({ engines: [], query: { q: 'x', kind: 'web', free_only: true, time_limit: 15 } });
    assert.match(saver, /name="free_only" value="true" role="switch" checked/);
    assert.match(saver, /<input type="radio" name="time_limit" value="15" checked><span>15 s<\/span>/);
    assert.match(saver, /free engines only · no cap · 15 s limit/, 'the folded settings say so');
    assert.match(saver, /<details class="xs-opts" open>/, 'and open when set');
    assert.ok(!/name="free_only"/.test(views.searchPage({ engines: [], query: { q: 'x', kind: 'images' } })), 'pictures keep their own controls');
    ok('stopping early: the id for Stop, a stopped search says so and what it cost; free engines only and a time limit');

    // A depth's steps, changed for one search: only the offered values, only the ones changed.
    const { stepsOf } = require('../server/http/search');
    assert.deepStrictEqual(stepsOf({ rewrites: '0', second_round: '', pages: '6' }), { rewrites: 0, pages_read: 6 });
    assert.strictEqual(stepsOf({ rewrites: '', second_round: '', pages: '' }), null, 'the depth\'s own');
    assert.deepStrictEqual(stepsOf({ rewrites: '9', pages: '4' }), null, 'only the values offered');
    let stepAsked = null;
    await streamSearch({ ai: { meStream: async (t, p, o) => { stepAsked = o.body; o.onEvent('done', v2); } }, token: 't', body: { q: 'x', depth: 'standard', rewrites: '0', pages: '10' }, engines: [], apiBase: null, dive: null, write: () => {} });
    assert.deepStrictEqual(stepAsked.steps, { rewrites: 0, pages_read: 10 });
    const tuned = views.searchPage({ engines: [], query: { q: 'x', kind: 'web', steps: { pages_read: 6 } } });
    assert.match(tuned, /<details class="xs-steps" open><summary>Steps<small>pages read 6<\/small>/);
    assert.match(tuned, /name="pages" value="6" checked/);
    assert.match(tuned, /name="rewrites" value="" checked><span>Depth<\/span>/);
    assert.match(views.searchPage({ engines: [], query: { q: 'x', kind: 'web' } }), /<details class="xs-steps"><summary>Steps<small>the depth&#39;s own<\/small>|<details class="xs-steps"><summary>Steps<small>the depth's own<\/small>/);
    ok("a depth's steps can be changed for one search: rewrites, a second round, pages read; each the depth's own until changed");

    // What each depth cost and took lately (AI's measurements, plan AD.34 item 5): words under each depth, the list's
    // numbers or the answer's with the switch on; nothing until a handful were measured.
    assert.strictEqual(views.measuredWords({ n: 40, cost_usd: { p50: 0.00075, p90: 0.001 }, time_ms: { p50: 1240, p90: 2100 } }), '~1.2 s · $0.0008');
    assert.strictEqual(views.measuredWords({ n: 40, cost_usd: { p50: 0.0234, p90: 0.03 }, time_ms: { p50: 13700, p90: 20000 } }), '~14 s · $0.023');
    assert.strictEqual(views.measuredWords({ n: 40, cost_usd: { p50: 0, p90: 0 }, time_ms: { p50: 900, p90: 900 } }), '~0.9 s · no fee');
    assert.strictEqual(views.measuredWords({ n: 2, cost_usd: { p50: 0.001, p90: 0.001 }, time_ms: { p50: 900, p90: 900 } }), '', 'two searches say nothing yet');
    const measured = [{ depth: 'fast', measured: { results: { n: 12, cost_usd: { p50: 0.00075, p90: 0.001 }, time_ms: { p50: 1200, p90: 1900 } }, answer: { n: 5, cost_usd: { p50: 0.0021, p90: 0.003 }, time_ms: { p50: 3400, p90: 5000 } } } }, { depth: 'deep', measured: { results: null, answer: null } }];
    const priced = views.searchPage({ engines: [], query: { q: 'x', kind: 'web', depth: 'fast' }, depths: measured });
    assert.match(priced, /<b>Fast<\/b><small>Two engines, merged<\/small><em class="xs-dm">~1\.2 s · \$0\.0008<\/em><em class="xs-dm xs-dm-a">~3\.4 s · \$0\.0021<\/em>/, 'the list and the answer numbers under the depth');
    assert.ok(!/<b>Deep<\/b><small>[^<]*<\/small><em/.test(priced), 'nothing measured, nothing said');
    assert.match(views.searchPage({ engines: [], query: { q: 'x', kind: 'web', answer: true }, depths: measured }), /class="xs-deep is-answer"/, 'with the answer on, the answer numbers show');
    // The page never waits for the measurements: the first view draws without them and asks AI behind it.
    const { createAi } = require('../server/ai');
    let depthAsks = 0;
    const fetchImpl = async (url) => {
        if (String(url).endsWith('/oauth/token')) return new Response(JSON.stringify({ access_token: 'svc', expires_in: 300, token_type: 'Bearer' }), { status: 200, headers: { 'content-type': 'application/json' } });
        if (String(url).includes('/search/depths')) { depthAsks++; return new Response(JSON.stringify({ depths: measured }), { status: 200, headers: { 'content-type': 'application/json' } }); }
        return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    };
    const client = createAi({ config: { ai: { url: 'http://ai.test', timeoutMs: 5000, waitMs: 1000, audience: 'ai', scope: '' }, oauth: { clientId: 'exchange', clientSecret: 's' }, networkInternalUrl: 'http://network.test', baseUrl: 'https://openvibe.exchange' }, fetchImpl, log: { warn() {}, log() {} } });
    assert.deepStrictEqual(client.searchDepths(), [], 'the first view draws without waiting');
    for (let i = 0; i < 50 && !client.searchDepths().length; i++) await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(client.searchDepths()[0].depth, 'fast', 'then the measurements are there');
    assert.strictEqual(depthAsks, 1, 'asked once a minute at most');
    ok('each depth says what it cost and took lately, the answer numbers with the switch on; the page never waits for them');

    // Watch for new results (plan AD.34 item 6): under a finished web search, saved on OpenVibe.Search with the person's
    // own session; the line the page shows says what happened.
    const watched = views.multiResults(v2, []);
    assert.match(watched, /<form method="post" action="\/search\/watch" class="xs-watch"><input type="hidden" name="q" value="lantern makers">/);
    assert.match(watched, /Watch for new results/);
    assert.ok(!/xs-watch/.test(views.multiResults({ results: [] }, [], { pending: 'searching' })), 'no button while it runs');
    const { saveWebWatch } = require('../server/http/search');
    const posts = [];
    const answering = (status) => async (url, init) => { posts.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) }); return new Response('{}', { status }); };
    const cfg = { searchService: { url: 'https://search.example', timeoutMs: 1000 } };
    const saved = await saveWebWatch({ config: cfg, token: 'person-session', q: 'lantern makers', fetchImpl: answering(201) });
    assert.ok(saved.ok);
    assert.match(saved.text, /^Watching the web for “lantern makers”/);
    assert.deepStrictEqual(posts[0], { url: 'https://search.example/api/v1/saved-searches', auth: 'Bearer person-session', body: { q: 'lantern makers', scope: 'web' } }, "the person's own session, scope web");
    assert.match((await saveWebWatch({ config: cfg, token: 't', q: 'x', fetchImpl: answering(200) })).text, /already watch the web/);
    const full = await saveWebWatch({ config: cfg, token: 't', q: 'x', fetchImpl: answering(409) });
    assert.ok(!full.ok);
    assert.match(full.text, /most searches allowed \(10\)/);
    assert.match((await saveWebWatch({ config: cfg, token: 't', q: 'x', fetchImpl: answering(401) })).text, /Sign out and in again/);
    assert.match((await saveWebWatch({ config: cfg, token: 't', q: 'x', fetchImpl: async () => { throw new Error('down'); } })).text, /could not be saved right now/);
    const okPage = views.searchPage({ engines: [], query: { q: 'x', kind: 'web', note: 'Watching the web for “x”', noteOk: true } });
    assert.match(okPage, /<p class="xs-note is-ok" role="status"><svg[^>]*>.*<\/svg><span>Watching the web/s, 'a success reads as one');
    ok('Watch: under a finished search, saved with the person\'s session, every outcome in words');

    // A linked search runs itself only when the server says so (a signed-in person, ?run=1, a web search).
    assert.match(views.searchPage({ engines: [], query: { q: 'x', kind: 'web', autorun: true } }), /data-stream="\/search\/stream" data-autorun="1">/);
    assert.ok(!/data-autorun/.test(views.searchPage({ engines: [], query: { q: 'x', kind: 'web' } })), 'never by default');
    ok('a linked search runs itself only when the server allows it');

    // The box suggests questions a web search answers, never the page's headings (11-20: "The engines35").
    const items = (html) => JSON.parse(((html.match(/data-ov-trending-items="([^"]+)"/) || [])[1] || '[]').replace(/&quot;/g, '"').replace(/&#39;/g, "'"));
    assert.ok(items(views.searchPage({ engines: [], query: { kind: 'web' } })).some((x) => /Louvre/.test(x)));
    assert.ok(items(views.searchPage({ engines: [], query: { kind: 'icons' } })).includes('home'));
    ok('the search box has its own examples for each kind');

    // "Get a key" in the code card opens the dashboard's key form (12-28: it pointed at /keys, which is no page).
    const card = views.codeCard('lantern makers', 'standard', false, 'https://api.openvibe.exchange');
    assert.match(card, /<a href="\/dashboard\/keys#new">Get a key<\/a>/);
    assert.ok(!/href="\/keys"/.test(card), 'never the old /keys address');
    ok('"Get a key" under a search opens the page where keys are made');

    console.log(`search-v2-page: ${pass} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
