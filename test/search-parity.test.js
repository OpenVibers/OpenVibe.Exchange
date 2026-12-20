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
assert.deepStrictEqual(stepsOf({ rewrites: '2', second: '3', pages: '6' }), { rewrites: 2, second_round: 3, pages_read: 6 }, 'form names map to request names');
assert.strictEqual(stepsOf({ rewrites: '9', second: '1', pages: '4' }), null, 'out-of-offer step values are dropped whole');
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
    { id: 'tavily', kinds: ['web'], available: false }, { id: 'pics', kinds: ['images'], available: true },
];
assert.deepStrictEqual(selectedEngines({}, engines, 'web'), { mode: 'single', engines: ['auto'] });
assert.deepStrictEqual(selectedEngines({ engine: 'brave' }, engines, 'web'), { mode: 'single', engines: ['brave'] });
assert.deepStrictEqual(selectedEngines({ mode: 'compare', first: 'exa', second: 'exa', third: 'pics' }, engines, 'web'), { mode: 'compare', engines: ['exa'] },
    'compare dedupes and drops engines that do not serve this kind');
assert.deepStrictEqual(selectedEngines({ mode: 'compare' }, engines, 'web'), { mode: 'compare', engines: ['exa', 'brave'] },
    'compare with no picks takes the serving available engines, still capped');

console.log('search-parity: categories and depths match AI, v2Body clamps fail closed, engine selection is bounded');

// ── Review FIX (Exchange#528): real dates, unsupported engines never pass, free-only through compare,
//    signed-out POSTs refuse before any engine call ──
const express = require('express');
const { createSearchRoutes, runSearch, payloadEngines } = require('../server/http/search');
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

    // Engines: explicit modes may only name serving, available engines.
    assert.deepStrictEqual(selectedEngines({ engine: 'tavily' }, engines, 'web'), { mode: 'single', engines: ['auto'] },
        'single: an unavailable named engine falls back to auto');
    assert.deepStrictEqual(selectedEngines({ engine: 'pics' }, engines, 'web'), { mode: 'single', engines: ['auto'] },
        'single: an engine that does not serve this kind falls back to auto');
    assert.deepStrictEqual(selectedEngines({ engine: 'nosuch' }, engines, 'web'), { mode: 'single', engines: ['auto'] },
        'single: an unknown engine falls back to auto');
    assert.deepStrictEqual(selectedEngines({ mode: 'compare', first: 'exa', second: 'tavily', third: 'brave' }, engines, 'web'), { mode: 'compare', engines: ['exa', 'brave'] },
        'compare: unavailable picks are dropped, never passed through');
    assert.deepStrictEqual(payloadEngines({ engines: ['tavily'] }, { mode: 'single', engines: ['auto'] }), {}, 'auto selection strips any built engines list');
    assert.deepStrictEqual(payloadEngines({ engines: ['tavily'] }, { mode: 'compare', engines: ['exa', 'brave'] }), { engines: ['exa', 'brave'] },
        'compare payload carries only the selected serving engines, never the form-built list');
    assert.deepStrictEqual(payloadEngines({ engines: ['tavily'] }, { mode: 'single', engines: ['brave'] }), { engines: ['brave'] }, 'a gated pick replaces the built list');

    // runSearch: free-only rides every compare payload; a single-web unsupported pick never reaches the wire.
    const payloads = [];
    const aiStub = { meRequest: async (_token, _path, opts) => { payloads.push(opts.body); return { receipt: { cost_usd: 0, engine: opts.body.engine || 'auto' }, results: [] }; } };
    const cmp = await runSearch({ ai: aiStub, token: 't', body: { q: 'x', mode: 'compare', first: 'exa', second: 'brave', free_only: 'true' }, kind: 'web', engines });
    assert.strictEqual(cmp.mode, 'compare');
    assert.strictEqual(payloads.length, 2, 'compare ran both engines');
    assert.ok(payloads.every((p) => p.free_only === true), 'free_only:true on EVERY compare payload: ' + JSON.stringify(payloads));
    payloads.length = 0;
    const single = await runSearch({ ai: aiStub, token: 't', body: { q: 'x', engine: 'tavily' }, kind: 'web', engines });
    assert.deepStrictEqual(single.engines, ['auto'], 'single-web unsupported pick becomes auto');
    assert.strictEqual(payloads[0].engines, undefined, 'no engines array crosses the wire for auto');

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

    console.log('search-parity FIX: real dates only with whole-range drops, unsupported engines gated, free-only through compare, signed-out POSTs refuse before any engine call');
})().catch((err) => { console.error(err); process.exit(1); });

