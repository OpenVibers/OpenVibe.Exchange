'use strict';
// Plan 157: a price on a public page is AI's, or it says Example. The deep dive's depths and a search's "Deep dive
// this" card fall back to built-in depths when AI does not send its own (its read failed, or answered with none);
// those prices are not a quote, so each place marks them Example and says why. With AI's depths, no Example shows.
//   node test/deep-dive-example-prices.test.js
const assert = require('assert');
const { boot } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');

const USER = { subject: 'usr_01JAB2C3D4E5F6G7H8J9K0MNPQ', username: 'probe' };
const NOTE = "Today&#39;s prices could not be read, so these are examples. The real price is held when a deep dive starts.";
const Q = 'Are heat pumps worth it in a cold climate?';
const badges = (html) => (html.match(/<span class="ovk-badge">Example<\/span>/g) || []).length;
const has = (html, text) => html.includes(text) || html.includes(text.replace('&#39;', '&#x27;')) || html.includes(text.replace('&#39;', "'"));

(async () => {
    const ai = createFakeAi();
    const live = ai.deepDiveDepths.bind(ai);
    const t = await boot({ ai });
    try {
        // AI answers: its prices, nothing marked Example.
        let r = await t.get('/deep-dive');
        assert.strictEqual(r.status, 200);
        assert.match(r.text, /\$0\.10/);
        assert.strictEqual(badges(r.text), 0, 'AI\'s own prices are not examples');
        assert.ok(!has(r.text, NOTE), 'no example line with AI\'s prices');
        r = await t.get(`/search?q=${encodeURIComponent(Q)}`);
        assert.match(r.text, /Deep dive this/);
        assert.ok(!/xs-dive-example/.test(r.text), 'the search card has no example line with AI\'s prices');

        // AI cannot be read: the built-in depths, each price marked Example, and the line that says why.
        ai.deepDiveDepths = async () => { throw Object.assign(new Error('AI is away'), { status: 503 }); };
        r = await t.get('/deep-dive');
        assert.strictEqual(r.status, 200);
        assert.match(r.text, /The depths and their prices/);
        assert.strictEqual(badges(r.text), 3, 'signed out: each of the three prices says Example');
        assert.ok(has(r.text, NOTE), 'signed out: the line says the prices are examples');
        r = await t.get('/deep-dive', { as: USER });
        assert.match(r.text, /<fieldset class="dd-depths"><legend>Depth<\/legend><p class="ovk-notice ovk-notice--warn"/, 'the form says it first');
        assert.strictEqual(badges(r.text), 3, 'signed in: each price on the form says Example');
        r = await t.get(`/search?q=${encodeURIComponent(Q)}`);
        assert.match(r.text, /<p class="xs-dive-example"><span class="ovk-badge">Example<\/span> /, 'the search card says Example');
        assert.ok(has(r.text, NOTE), 'the search card says why');

        // AI answers with no depths: the same.
        ai.deepDiveDepths = async () => ({ kind: 'research', depths: [], unavailable: true });
        r = await t.get('/deep-dive');
        assert.strictEqual(badges(r.text), 3, 'no depths from AI: still examples');

        // AI is back: no Example.
        ai.deepDiveDepths = live;
        r = await t.get(`/search?q=${encodeURIComponent(`${Q} again`)}`);
        assert.ok(!/xs-dive-example/.test(r.text));
    } finally {
        await t.close();
    }
    process.stdout.write('deep dive prices: AI\'s own are plain; the built-in ones say Example on /deep-dive (signed in and out) and on a search\'s card\n');
})().catch((err) => { console.error(err); process.exit(1); });
