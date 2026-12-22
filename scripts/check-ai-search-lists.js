#!/usr/bin/env node
'use strict';
/**
 * R6 parity (item 114): Exchange's search categories and depths against OpenVibe.AI's live lists on its main branch.
 * test/search-parity.test.js pins Exchange's constants to a snapshot of AI's; this check, run in CI, reads AI's
 * current source (public, read-only, never executed: the lists are parsed out of the text) and fails when they
 * differ, so the snapshot cannot drift unnoticed.
 *
 *   node scripts/check-ai-search-lists.js          # reads AI main from GitHub
 *   AI_REF=<sha|branch> node scripts/check-ai-search-lists.js
 */
const RAW = 'https://raw.githubusercontent.com/OpenVibers/OpenVibe.AI';

/** The top-level keys of `const CATEGORIES = Object.freeze({ ... });` in AI's server/search/extras.js. */
function categoryNamesOf(source) {
    const start = source.search(/const CATEGORIES = Object\.freeze\(\{\s*\n/);
    if (start < 0) throw new Error('AI extras.js: CATEGORIES block not found');
    const body = source.slice(start);
    const end = body.search(/\n\}\);/);
    if (end < 0) throw new Error('AI extras.js: CATEGORIES block has no end');
    const names = [...body.slice(0, end).matchAll(/^ {4}([a-z_][a-z0-9_]*):\s*\{/gm)].map((m) => m[1]);
    if (!names.length) throw new Error('AI extras.js: no category names found');
    return names;
}
/** `const DEPTHS = ['instant', ...];` in AI's server/search/depth-stats.js. */
function depthsOf(source) {
    const m = /const DEPTHS = \[([^\]]*)\]/.exec(source);
    if (!m) throw new Error('AI depth-stats.js: DEPTHS not found');
    return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}
function compare(name, ours, theirs) {
    const same = ours.length === theirs.length && ours.every((x, i) => x === theirs[i]);
    return same ? null : `${name} differ: Exchange [${ours.join(', ')}] vs AI [${theirs.join(', ')}]`;
}

async function main() {
    const { CATEGORIES, DEPTHS } = require('../server/http/search');
    const ref = process.env.AI_REF || 'main';
    const read = async (path) => {
        const r = await fetch(`${RAW}/${encodeURIComponent(ref)}/${path}`, { signal: AbortSignal.timeout(20_000) });
        if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
        return r.text();
    };
    const [extras, depthStats] = await Promise.all([read('server/search/extras.js'), read('server/search/depth-stats.js')]);
    const problems = [compare('Categories', CATEGORIES, categoryNamesOf(extras)), compare('Depths', DEPTHS, depthsOf(depthStats))].filter(Boolean);
    if (problems.length) {
        for (const p of problems) console.error(p);
        console.error('Update CATEGORIES/DEPTHS in server/http/search.js, test/search-parity.test.js and docs/parity-matrix.md together.');
        process.exit(1);
    }
    console.log(`Exchange search categories (${CATEGORIES.length}) and depths (${DEPTHS.length}) match OpenVibe.AI ${ref}.`);
}

if (require.main === module) main().catch((err) => { console.error(String((err && err.message) || err)); process.exit(1); });
module.exports = { categoryNamesOf, depthsOf, compare };
