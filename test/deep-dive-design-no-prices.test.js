'use strict';
// Plan 157: a price on a page is AI's, or it says Example. The design deep dive's start page (views/deep-dive.js
// homePage) was no longer routed since /deep-dive became the general deep dive, yet it still held its own depth prices
// ($0.20 / $0.50 / $1.20) that any caller could show as a quote. It is gone: the design views only read old runs, and a
// run shows the price AI held for it. Every /deep-dive page, with AI away or not, never shows those built-in prices.
//   node test/deep-dive-design-no-prices.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { boot } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');

const USER = { subject: 'usr_01JAB2C3D4E5F6G7H8J9K0MNPQ', username: 'probe' };
const DESIGN_PRICES = ['$0.20', '$0.50', '$1.20'];
const noDesignPrices = (html, where) => DESIGN_PRICES.forEach((p) => assert.ok(!html.includes(p), `${where}: no built-in design price ${p}`));

// The design views have no start page and no price list of their own.
const views = require('../server/views/deep-dive');
assert.strictEqual(views.homePage, undefined, 'the unrouted design start page is gone');
assert.deepStrictEqual(Object.keys(views).sort(), ['STEP_LABELS', 'codeSources', 'exportMarkdown', 'reportPage', 'runPage']);
const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'views', 'deep-dive.js'), 'utf8');
assert.ok(!/price_usd:\s*\d/.test(src), 'no price written in the design views');

(async () => {
    const ai = createFakeAi();
    const t = await boot({ ai });
    try {
        // A design run started before 11-15: its page shows the price AI held for it, not a built-in one.
        ai.deepDives.set('run_DESIGN', { id: 'run_DESIGN', run_id: 'run_DESIGN', kind: 'design', question: 'a pricing page', depth: 'quick', price_usd: 0.37, status: 'running', step: 'plan', progress: 0.1, steps: [], candidates: [], captures: [], report: null, error: null, owner: { type: 'user', id: USER.subject }, created_at: new Date().toISOString() });
        let r = await t.get('/deep-dive/run_DESIGN', { as: USER });
        assert.strictEqual(r.status, 200);
        assert.match(r.text, /Design deep dives now live on OpenVibe\.Design/);
        assert.match(r.text, /quick deep dive · \$0\.37 held/, 'the run\'s own held price');
        noDesignPrices(r.text, 'design run');

        // AI cannot be read: the general deep dive's examples (marked Example), never the design ones.
        ai.deepDiveDepths = async () => { throw Object.assign(new Error('AI is away'), { status: 503 }); };
        for (const [url, as, status] of [['/deep-dive', null, 200], ['/deep-dive', USER, 200], ['/deep-dive/run_DESIGN', null, 401]]) {
            r = await t.get(url, as ? { as } : {});
            assert.strictEqual(r.status, status, url);
            assert.ok(!/Expert design research/.test(r.text), `${url}: not the old design start page`);
            assert.match(r.text, /<span class="ovk-badge">Example<\/span>/, `${url}: fallback prices say Example`);
            noDesignPrices(r.text, `${url}${as ? ' signed in' : ''}`);
        }
    } finally {
        await t.close();
    }
    process.stdout.write('design deep dive: no start page or built-in prices; an old run shows its own held price; /deep-dive never shows $0.20/$0.50/$1.20\n');
})().catch((err) => { console.error(err); process.exit(1); });
