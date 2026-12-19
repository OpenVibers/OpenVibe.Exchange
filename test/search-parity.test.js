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
