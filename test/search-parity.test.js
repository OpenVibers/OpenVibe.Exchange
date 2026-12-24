'use strict';
// R6 parity (item 114), Exchange search slice: the search page's form fields must mean exactly what
// AI's search v2 contract means — same categories, same depths, same clamps — and every boundary
// (unknown category/depth/engine, out-of-range steps and time limits, malformed sites and dates,
// non-web addresses) must fail closed to the documented default, never through to the paid fabric.
// The cross-service rows live in docs/parity-matrix.md; this file is the Exchange evidence.
const assert = require('assert');
const { v2Body, stepsOf, selectedEngines, DEPTHS, CATEGORIES, pageOf, decisionsOf } = require('../server/http/search');

// AI server/search/extras.js CATEGORY_NAMES and server/search/depth-stats.js DEPTHS, read on main.
assert.deepStrictEqual(CATEGORIES, ['news', 'tech_news', 'research', 'company', 'people', 'code', 'financial', 'pdf', 'security', 'personal_site', 'podcast'],
    'Exchange categories are exactly AI\'s category names');
assert.deepStrictEqual(DEPTHS, ['instant', 'fast', 'standard', 'deep'], 'Exchange depths are exactly AI\'s depths');

// Category + depth boundaries.
assert.strictEqual(v2Body({ q: 'x', category: 'pdf' }, {}).category, 'pdf');
assert.strictEqual(v2Body({ q: 'x', category: 'shopping' }, {}).category, undefined, 'an unknown category is dropped, never sent');
assert.deepStrictEqual([v2Body({ q: 'x', depth: 'deep' }, {}).depth, v2Body({ q: 'x', depth: 'deep' }, {}).limit], ['deep', 15]);
assert.deepStrictEqual([v2Body({ q: 'x', depth: 'warp' }, {}).depth, v2Body({ q: 'x', depth: 'warp' }, {}).limit], ['fast', 10], 'an unknown depth falls back to fast/10');

// Steps: only the page's offered values survive, renamed to the request's names.
assert.deepStrictEqual(stepsOf({ rewrites: '2', second_round: '3', pages: '6' }), { rewrites: 2, second_round: 3, pages_read: 6 }, 'form names map to request names');
assert.strictEqual(stepsOf({ rewrites: '9', second_round: '1', pages: '4' }), null, 'out-of-offer step values are dropped whole');
assert.strictEqual(stepsOf({ second: 'brave' }), null, '`second` is the compare form\'s second engine, never a step');
assert.deepStrictEqual(v2Body({ q: 'x', rewrites: '1' }, {}).steps, { rewrites: 1 });

// Time limits: only the offered seconds become max_time_ms.
assert.strictEqual(v2Body({ q: 'x', time_limit: '15' }, {}).max_time_ms, 15000);
assert.strictEqual(v2Body({ q: 'x', time_limit: '7' }, {}).max_time_ms, undefined);

// Sites in/out: scheme/path/www stripped, hostname shape enforced, capped at 20.
const sites = v2Body({ q: 'x', include: 'https://www.Example.COM/a/b, bad_host, sub.example.co.uk', exclude: 'spam.example.org' }, {});
assert.deepStrictEqual(sites.include_domains, ['example.com', 'sub.example.co.uk']);
assert.deepStrictEqual(sites.exclude_domains, ['spam.example.org']);
const many = Array.from({ length: 25 }, (_, i) => `s${i}.example.com`).join(' ');
assert.strictEqual(v2Body({ q: 'x', include: many }, {}).include_domains.length, 20);

// Dates: shape-checked, and `to` before `from` is dropped with its pair.
assert.strictEqual(v2Body({ q: 'x', from: '2026-01-01', to: '2026-02-01' }, {}).to, '2026-02-01');
assert.strictEqual(v2Body({ q: 'x', from: '2026-02-01', to: '2026-01-01' }, {}).to, undefined);
assert.strictEqual(v2Body({ q: 'x', from: 'yesterday' }, {}).from, undefined);

// Engines: named passes (trimmed to 80), auto/absent sends none.
assert.deepStrictEqual(v2Body({ q: 'x', engine: 'exa' }, {}).engines, ['exa']);
assert.strictEqual(v2Body({ q: 'x', engine: 'auto' }, {}).engines, undefined);
assert.strictEqual(v2Body({ q: 'x' }, {}).engines, undefined);

// Similar-to: a bare host gains https; anything not a web page is refused.
assert.strictEqual(pageOf('example.com/page'), 'https://example.com/page');
assert.strictEqual(pageOf('localhost/admin'), null);
assert.strictEqual(pageOf('ftp://example.com/x'), null);
assert.strictEqual(v2Body({ q: 'x', similar: 'example.com/a' }, {}).similar_to, 'https://example.com/a');

// Decisions: one yes/no question per line, capped at ten.
assert.deepStrictEqual(decisionsOf('Is X true?\nIs Y true?'), { questions: { q1: { type: 'yes_no', instructions: 'Is X true?' }, q2: { type: 'yes_no', instructions: 'Is Y true?' } } });
assert.strictEqual(Object.keys(decisionsOf(Array.from({ length: 12 }, (_, i) => 'Q' + i).join('\n')).questions).length, 10);

// Answer flag and free-only pass only when asked.
assert.strictEqual(v2Body({ q: 'x', answer: 'on' }, {}).output, 'answer');
assert.strictEqual(v2Body({ q: 'x' }, {}).output, undefined);
assert.strictEqual(v2Body({ q: 'x', free_only: 'true' }, {}).free_only, true);

// selectedEngines: single is auto-or-named; compare dedupes, keeps only serving engines, caps at three.
const engines = [
    { id: 'exa', kinds: ['web'], available: true }, { id: 'brave', kinds: ['web'], available: true },
    { id: 'tavily', kinds: ['web'], available: false, byok: true }, { id: 'pics', kinds: ['images'], available: true },
    { id: 'idle', kinds: ['web'], available: false },
];
assert.deepStrictEqual(selectedEngines({}, engines, 'web'), { mode: 'single', engines: ['auto'] });
assert.deepStrictEqual(selectedEngines({ engine: 'brave' }, engines, 'web'), { mode: 'single', engines: ['brave'] });
assert.deepStrictEqual(selectedEngines({ mode: 'compare', first: 'exa', second: 'exa', third: 'pics' }, engines, 'web'),
    { mode: 'compare', engines: ['exa'], notice: 'Not searched: pics does not serve this kind of search.' },
    'compare dedupes, drops engines that do not serve this kind, and says so');
assert.deepStrictEqual(selectedEngines({ mode: 'compare' }, engines, 'web'), { mode: 'compare', engines: ['exa', 'brave'] },
    'compare with no picks takes the serving available engines, still capped');

console.log('search-parity: categories and depths match AI, v2Body clamps fail closed, engine selection is bounded');

// ── Review FIX (Exchange#528): real dates, unsupported engines never pass, free-only through compare,
//    signed-out POSTs refuse before any engine call ──
const express = require('express');
const { createSearchRoutes, runSearch, streamSearch, payloadEngines } = require('../server/http/search');
const { createServer } = require('http');
(async () => {
    // Dates: impossible calendar dates never reach the wire; an inverted range drops BOTH ends.
    const feb30 = v2Body({ q: 'x', from: '2026-02-30', to: '2026-03-01' }, {});
    assert.strictEqual(feb30.from, undefined, '2026-02-30 is not a date: from dropped');
    assert.strictEqual(feb30.to, '2026-03-01', 'the valid end survives alone');
    assert.strictEqual(v2Body({ q: 'x', from: '2024-02-29' }, {}).from, '2024-02-29', 'leap day is real');
    assert.strictEqual(v2Body({ q: 'x', from: '2026-02-29' }, {}).from, undefined, '2026 is not a leap year');
    assert.strictEqual(v2Body({ q: 'x', from: '2026-13-01' }, {}).from, undefined, 'month 13 dropped');
    const inverted = v2Body({ q: 'x', from: '2026-02-01', to: '2026-01-01' }, {});
    assert.strictEqual(inverted.from, undefined, 'inverted range: from dropped too, not kept one-sided');
    assert.strictEqual(inverted.to, undefined, 'inverted range: to dropped');

    // Engines (review on be50ab8, point 1): a bring-your-own-key engine is marked unavailable for everyone, yet runs on
    // the person's own saved key, so a pick of it stays picked, single and compare alike.
    assert.deepStrictEqual(selectedEngines({ engine: 'tavily' }, engines, 'web'), { mode: 'single', engines: ['tavily'] },
        'single: a picked own-key engine stays picked');
    assert.deepStrictEqual(selectedEngines({ mode: 'compare', first: 'exa', second: 'tavily' }, engines, 'web'), { mode: 'compare', engines: ['exa', 'tavily'] },
        'compare: a picked own-key engine stays picked, so two engines are compared');
    // Refused only when unknown, the wrong kind, or not set up (and not own-key): said, and nothing runs in its place.
    const single = (engine) => selectedEngines({ engine }, engines, 'web');
    assert.deepStrictEqual(single('pics'), { mode: 'single', engines: ['auto'], blocked: true, notice: 'Not searched: pics does not serve this kind of search. Nothing was searched; choose another engine, or Auto.' });
    assert.deepStrictEqual(single('nosuch'), { mode: 'single', engines: ['auto'], blocked: true, notice: 'Not searched: nosuch does not serve this kind of search. Nothing was searched; choose another engine, or Auto.' });
    assert.deepStrictEqual(single('idle'), { mode: 'single', engines: ['auto'], blocked: true, notice: 'Not searched: idle is not set up yet. Nothing was searched; choose another engine, or Auto.' });
    assert.deepStrictEqual(selectedEngines({ mode: 'compare', first: 'exa', second: 'idle', third: 'brave' }, engines, 'web'),
        { mode: 'compare', engines: ['exa', 'brave'], notice: 'Not searched: idle is not set up yet.' }, 'compare: a refused pick is dropped and said');
    assert.deepStrictEqual(selectedEngines({ mode: 'compare', first: 'nosuch', second: 'idle' }, engines, 'web').engines, [],
        'compare: refused picks are never replaced by default engines behind the person\'s back');
    // Follow-up 1: AI's engine list unreadable (searchEngines() answers []) — a named pick cannot be checked, so it is
    // said and nothing is searched, instead of silently becoming auto.
    const unread = selectedEngines({ engine: 'tavily' }, [], 'web');
    assert.strictEqual(unread.blocked, true, 'a named pick with no engine list is blocked');
    assert.match(unread.notice, /could not be read from OpenVibe\.AI/);
    assert.strictEqual(selectedEngines({ mode: 'compare', first: 'exa', second: 'brave' }, [], 'web').blocked, true);
    assert.deepStrictEqual(selectedEngines({}, [], 'web'), { mode: 'single', engines: ['auto'] }, 'Auto needs no list and still runs');
    assert.deepStrictEqual(payloadEngines({ engines: ['tavily'] }, { mode: 'single', engines: ['auto'] }), {}, 'auto selection strips any built engines list');
    assert.deepStrictEqual(payloadEngines({ engines: ['tavily'] }, { mode: 'compare', engines: ['exa', 'brave'] }), { engines: ['exa', 'brave'] },
        'compare payload carries only the selected serving engines, never the form-built list');
    assert.deepStrictEqual(payloadEngines({ engines: ['tavily'] }, { mode: 'single', engines: ['brave'] }), { engines: ['brave'] }, 'a gated pick replaces the built list');

    // runSearch: free-only rides every compare payload, each naming its one engine in `engines` (free_only makes AI
    // answer with its v2 handler, which reads `engines` and runs Auto without it: both columns would be Auto's).
    const payloads = [];
    const aiStub = { meRequest: async (_token, _path, opts) => { payloads.push(opts.body); return { receipt: { cost_usd: 0, engine: opts.body.engine || 'auto' }, results: [] }; } };
    const cmp = await runSearch({ ai: aiStub, token: 't', body: { q: 'x', mode: 'compare', first: 'exa', second: 'brave', free_only: 'true' }, kind: 'web', engines });
    assert.strictEqual(cmp.mode, 'compare');
    assert.deepStrictEqual(payloads, [
        { q: 'x', engines: ['exa'], limit: 6, free_only: true },
        { q: 'x', engines: ['brave'], limit: 6, free_only: true },
    ], 'each free-only compare call names exactly its own engine, as v2 reads it');
    payloads.length = 0;
    await runSearch({ ai: aiStub, token: 't', body: { q: 'x', mode: 'compare', first: 'exa', second: 'brave' }, kind: 'web', engines });
    assert.deepStrictEqual(payloads, [{ q: 'x', engine: 'exa', limit: 6 }, { q: 'x', engine: 'brave', limit: 6 }], 'a paid comparison stays v1, one engine each');
    payloads.length = 0;
    // Free engines only is web search's (AI's v2 refuses its fields for pictures and icons): asked with another kind,
    // nothing runs and the page says why, rather than a search that fails or may charge.
    for (const kind of ['images', 'icons']) {
        const out = await runSearch({ ai: aiStub, token: 't', body: { q: 'x', free_only: 'true' }, kind, engines });
        assert.strictEqual(payloads.length, 0, `${kind} + free_only: no call to AI`);
        assert.match(out.note, /Free engines only is for web search/, `${kind} + free_only: said`);
        assert.match(out.note, /nothing was charged/);
    }
    await runSearch({ ai: aiStub, token: 't', body: { q: 'x', engine: 'pics' }, kind: 'images', engines });
    assert.deepStrictEqual(payloads, [{ q: 'x', engine: 'pics', limit: 6 }], 'a picture search without free_only runs as before, with no free_only');
    payloads.length = 0;
    const own = await runSearch({ ai: aiStub, token: 't', body: { q: 'x', engine: 'tavily' }, kind: 'web', engines });
    assert.deepStrictEqual(own.engines, ['tavily'], 'single-web own-key pick stays picked');
    assert.deepStrictEqual(payloads[0].engines, ['tavily'], 'the own-key engine, and only it, crosses the wire');
    payloads.length = 0;
    const ownCmp = await runSearch({ ai: aiStub, token: 't', body: { q: 'x', mode: 'compare', first: 'exa', second: 'tavily' }, kind: 'web', engines });
    assert.deepStrictEqual(payloads.map((p) => p.engine), ['exa', 'tavily'], 'compare runs the own-key pick');
    assert.ok(!/Choose two or three/.test(ownCmp.note), 'no "choose two or three" when an own-key engine is the second pick');
    payloads.length = 0;
    const refused = await runSearch({ ai: aiStub, token: 't', body: { q: 'x', engine: 'nosuch' }, kind: 'web', engines });
    assert.strictEqual(payloads.length, 0, 'an unknown pick runs nothing (no other engine on the person\'s allowance)');
    assert.match(refused.note, /nosuch does not serve/, 'and the page says why');
    const unreadRun = await runSearch({ ai: aiStub, token: 't', body: { q: 'x', engine: 'exa' }, kind: 'web', engines: [] });
    assert.strictEqual(payloads.length, 0, 'engine list unreadable: a named pick runs nothing');
    assert.match(unreadRun.note, /could not be read/, 'and the page shows a notice');
    const unreadAuto = await runSearch({ ai: aiStub, token: 't', body: { q: 'x' }, kind: 'web', engines: [] });
    assert.strictEqual(payloads.length, 1, 'Auto still runs without the list');
    assert.strictEqual(payloads[0].engines, undefined, 'no engines array crosses the wire for auto');
    assert.strictEqual(unreadAuto.note, '');
    payloads.length = 0;
    // The streamed path refuses the same way, before any call.
    const events = [];
    let streamed = 0;
    await streamSearch({ ai: { meStream: async () => { streamed++; } }, token: 't', body: { q: 'x', engine: 'nosuch' }, engines, write: (e, d) => events.push([e, d]) });
    assert.strictEqual(streamed, 0, 'stream: a refused pick never reaches AI');
    assert.strictEqual(events[0][0], 'failed');
    assert.match(events[0][1].live, /nosuch does not serve/);
    await streamSearch({ ai: { meStream: async () => { streamed++; } }, token: 't', body: { q: 'x', engine: 'tavily' }, engines, write: () => {} });
    assert.strictEqual(streamed, 1, 'stream: an own-key pick runs');

    // Follow-up 2: the CI check that reads AI's live lists parses them out of AI's source text.
    const { categoryNamesOf, depthsOf, compare } = require('../scripts/check-ai-search-lists');
    const extrasFixture = "const CATEGORIES = Object.freeze({\n    news: { label: 'News', words: 'news' },\n    tech_news: { label: 'Tech',\n        match: (h) => /x/.test(h) },\n    pdf: { label: 'PDFs' },\n});\nconst CATEGORY_NAMES = Object.keys(CATEGORIES);";
    assert.deepStrictEqual(categoryNamesOf(extrasFixture), ['news', 'tech_news', 'pdf']);
    assert.deepStrictEqual(depthsOf("const DEPTHS = ['instant', 'fast', 'standard', 'deep'];"), ['instant', 'fast', 'standard', 'deep']);
    assert.strictEqual(compare('Depths', DEPTHS, ['instant', 'fast', 'standard', 'deep']), null);
    assert.match(compare('Categories', CATEGORIES, ['news']), /Categories differ/);
    assert.throws(() => categoryNamesOf('nothing here'), /not found/);

    // Signed-out: POST /search redirects and POST /search/stream refuses 401 — before any engine call.
    let engineCalls = 0;
    const aiRoutes = {
        searchEngines: async () => engines, deepDiveDepths: async () => null, searchDepths: () => [],
        meRequest: async () => { engineCalls++; return { receipt: { cost_usd: 0 }, results: [] }; },
        meStream: async () => { engineCalls++; },
    };
    const app = express();
    const router = createSearchRoutes({ config: { baseUrl: 'http://exchange.test', api: { publicUrl: 'http://api.test' }, ai: { searchTimeoutMs: 1000 } }, ai: aiRoutes });
    app.use(router);
    const srv = createServer(app);
    await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
    try {
        const base = `http://127.0.0.1:${srv.address().port}`;
        const form = 'q=lanterns';
        const streamRes = await fetch(base + '/search/stream', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form, redirect: 'manual' });
        assert.strictEqual(streamRes.status, 401, 'signed-out POST /search/stream is refused 401');
        const postRes = await fetch(base + '/search', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form, redirect: 'manual' });
        assert.strictEqual(postRes.status, 303, 'signed-out POST /search redirects to sign-in');
        assert.match(postRes.headers.get('location') || '', /\/auth\/login/, 'redirect target is the sign-in page');
        assert.strictEqual(engineCalls, 0, 'no engine was called for a signed-out visitor');
    } finally { srv.close(); }

    // Review on 8eadac04, points 2–4: the rendered form, sent the way a browser sends it, through the real route.
    // A browser posts every named control of the form (and those that name it with form=), checked boxes and radios
    // only, a select's chosen option (or its first): this serializer does the same with the page's HTML.
    const dec = (v) => v.replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const attrsOf = (tag) => Object.fromEntries([...tag.matchAll(/\s([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1].toLowerCase(), m[2] == null ? '' : dec(m[2])]));
    function formPairs(html, id = 'xs-form') {
        const start = html.indexOf(`<form id="${id}"`);
        assert.ok(start >= 0, 'the page has the search form');
        const end = html.indexOf('</form>', start);
        const pairs = [];
        for (const m of html.matchAll(/<input\b[^>]*>|<select\b[^>]*>[\s\S]*?<\/select>|<textarea\b[^>]*>[\s\S]*?<\/textarea>/g)) {
            const open = m[0].slice(0, m[0].indexOf('>') + 1);
            const a = attrsOf(open);
            if (!a.name || 'disabled' in a) continue;
            if (!((m.index > start && m.index < end) || a.form === id)) continue;
            if (open.startsWith('<input')) {
                const type = (a.type || 'text').toLowerCase();
                if (['submit', 'button', 'reset', 'image'].includes(type)) continue;
                if ((type === 'radio' || type === 'checkbox') && !('checked' in a)) continue;
                pairs.push([a.name, a.value == null ? (type === 'checkbox' || type === 'radio' ? 'on' : '') : a.value]);
            } else if (open.startsWith('<select')) {
                const options = [...m[0].matchAll(/<option\b[^>]*>/g)].map((o) => attrsOf(o[0]));
                const pick = options.find((o) => 'selected' in o) || options[0];
                if (pick) pairs.push([a.name, pick.value || '']);
            } else pairs.push([a.name, dec(m[0].slice(open.length, -'</textarea>'.length)).replace(/^\n/, '')]);
        }
        return pairs;
    }
    // A person choosing a radio: the group's one value changes.
    const choose = (pairs, name, value) => pairs.map(([k, v]) => [k, k === name ? value : v]);
    const valuesOf = (pairs, name) => pairs.filter(([k]) => k === name).map(([, v]) => v);
    {
        const calls = [];
        const aiForm = {
            searchEngines: async () => engines, deepDiveDepths: async () => null, searchDepths: () => [],
            meRequest: async (_t, path, opts) => { calls.push({ path, body: opts.body }); return { receipt: { cost_usd: 0 }, results: [] }; },
        };
        const formApp = express();
        formApp.use((req, _res, next) => { req.viewer = { kind: 'user', token: 't' }; next(); });
        formApp.use(createSearchRoutes({ config: { baseUrl: 'http://exchange.test', api: { publicUrl: 'http://api.test' }, ai: { searchTimeoutMs: 1000 } }, ai: aiForm }));
        const formSrv = createServer(formApp);
        await new Promise((ok) => formSrv.listen(0, '127.0.0.1', ok));
        try {
            const base = `http://127.0.0.1:${formSrv.address().port}`;
            const get = async (qs) => { const r = await fetch(`${base}/search?${qs}`); assert.strictEqual(r.status, 200); return r.text(); };
            const post = async (pairs) => {
                const r = await fetch(base + '/search', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin' }, body: new URLSearchParams(pairs).toString() });
                assert.strictEqual(r.status, 200, 'the search page comes back');
                return r.text();
            };

            // Point 2: the web page with a second round of 2 chosen. One engine: the step reaches AI as second_round.
            const page = await get('q=lanterns&second_round=2');
            const sent = formPairs(page);
            assert.deepStrictEqual(valuesOf(sent, 'second'), ['brave'], 'one control named second: the compare form\'s second engine');
            assert.deepStrictEqual(valuesOf(sent, 'second_round'), ['2'], 'the step has its own name');
            await post(sent);
            assert.strictEqual(calls.length, 1);
            assert.deepStrictEqual(calls[0].body.steps, { second_round: 2 }, 'the chosen second round reaches AI from the real form');
            calls.length = 0;
            // …switched to Compare and sent: both engines run, each its own call.
            await post(choose(sent, 'mode', 'compare'));
            assert.deepStrictEqual(calls.map((c) => c.body.engine), ['exa', 'brave'], 'Compare from the serialized web form runs both engines');

            // Point 3: a free-only comparison, then its page's form sent again: still free-only, each engine named.
            calls.length = 0;
            const free = formPairs(await get('q=lanterns&free=1'));
            assert.deepStrictEqual(valuesOf(free, 'free_only'), ['true']);
            const comparePage = await post(choose(free, 'mode', 'compare'));
            const firstRun = calls.map((c) => c.body);
            assert.deepStrictEqual(firstRun.map((b) => [b.engines, b.free_only]), [[['exa'], true], [['brave'], true]], 'first free-only comparison');
            assert.match(comparePage, /free engines only/, 'the page says the comparison was free-only');
            const again = formPairs(comparePage);
            assert.deepStrictEqual(valuesOf(again, 'free_only'), ['true'], 'the Compare form keeps Free engines only, checked');
            assert.deepStrictEqual(valuesOf(again, 'mode'), ['compare']);
            calls.length = 0;
            await post(again);
            assert.deepStrictEqual(calls.map((c) => [c.body.engines, c.body.free_only, c.body.engine]), [[['exa'], true, undefined], [['brave'], true, undefined]],
                'the second submission is free-only too, never a paid comparison');

            // Point 4: Free engines only checked on the web form, then Pictures: nothing runs, and the page says why.
            calls.length = 0;
            assert.match(await get('q=lanterns&free=1'), /Free engines only<small>Web search only\./, 'the switch says it is for web search before anything is sent');
            const pictures = await post(choose(free, 'kind', 'images'));
            assert.strictEqual(calls.length, 0, 'a picture search with free_only never reaches AI');
            assert.match(pictures, /Free engines only is for web search; a picture search cannot be held to it\. Nothing was searched and nothing was charged\./);
            assert.doesNotMatch(pictures, /free engines only ·|· free engines only/, 'the pictures page does not claim free-only');
            const icons = await post(choose(free, 'kind', 'icons'));
            assert.strictEqual(calls.length, 0, 'an icon search with free_only never reaches AI');
            assert.match(icons, /an icon search cannot be held to it/);
        } finally { formSrv.close(); }
    }

    console.log('search-parity FIX: real dates only with whole-range drops, own-key picks kept, refused picks said and never replaced, unreadable engine list blocks named picks, AI-list check parses, free-only through compare with each engine named, distinct step and engine names in the sent form, free-only kept in Compare, web-only free_only refused for pictures and icons, signed-out POSTs refuse before any engine call');
})().catch((err) => { console.error(err); process.exit(1); });

