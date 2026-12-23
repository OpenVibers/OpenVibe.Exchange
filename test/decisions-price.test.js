'use strict';
// /decisions reads Google's Decisions API price, and whether it answers now, from OpenVibe.AI's public
// GET /api/v1/decisions/models (plan 157), through the real AI client: the page writes no price of its own. AI down
// from the start says the price is not available; a list kept past five minutes says it is the last known price and
// claims nothing about now; a free (null) price, a bad body or a bad number never reads as a price or as free.
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createAi } = require('../server/ai');
const { geminiFacts, decisionsPage } = require('../server/views/decisions');

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const gemini = (over = {}) => ({ id: 'gemini/gemini-decision-1', provider: 'gemini', name: "Google's Decisions API", price_in_per_mtok: 0.07, price_out_per_mtok: 0, calibrated: true, available: false, ...over });

(async () => {
    // The real client, a stub AI.
    let models = [gemini()];
    let status = 200;
    const seen = [];
    const t = await boot({ aiFetchImpl: async (url) => {
        const u = String(url);
        if (u.endsWith('/api/v1/decisions/models')) { seen.push(u); return json(status === 200 ? { generated_at: '2026-12-23T10:00:00Z', models } : { error: 'down' }, status); }
        return json({ error: 'not stubbed' }, 404);
    } });
    try {
        await check('the page shows AI\'s price and whether Google answers now', async () => {
            const r = await t.get('/decisions');
            assert.strictEqual(r.status, 200);
            assert.ok(seen.length >= 1, 'AI was asked');
            assert.ok(r.text.includes('$0.07 per 1M input tokens. Output is free.'), 'AI\'s price');
            assert.ok(!r.text.includes('$0.10 per 1M'), 'no price written in the code');
            assert.ok(r.text.includes('Right now Google&#39;s Decisions API is not answering, so the router answers text.'), 'AI says Google is not answering');
            assert.ok(/^public, max-age=60/.test(r.headers.get('cache-control') || ''), 'still a public page');
        });
    } finally { await t.close(); }

    await check('AI down from the start: not available, and no number', async () => {
        const down = await boot({ aiFetchImpl: async () => json({ error: 'down' }, 503) });
        try {
            const r = await down.get('/decisions');
            assert.strictEqual(r.status, 200);
            assert.ok(r.text.includes('Not available right now: OpenVibe.AI did not answer.'));
            assert.ok(!/\$\d[\d.]* per 1M input tokens/.test(r.text), 'no invented price');
            assert.ok(!r.text.includes('Right now Google'), 'nothing said about now');
        } finally { await down.close(); }
    });

    await check('the client: one fetch for two reads at once, the last list kept, stale past five minutes', async () => {
        let clock = 1_000_000;
        let fail = false;
        const calls = [];
        let release = null;
        const fetchImpl = async (url) => {
            calls.push(String(url));
            if (!release) await new Promise((r) => { release = r; setTimeout(r, 5); });
            if (fail) return json({ error: 'down' }, 502);
            return json({ models: [gemini({ price_in_per_mtok: 0.25, available: true })] });
        };
        const config = { ai: { url: 'http://ai.test', timeoutMs: 30_000, audience: 'ai', scope: '' }, oauth: {}, networkInternalUrl: 'http://network.test' };
        const ai = createAi({ config, fetchImpl, log: { warn() {} }, now: () => clock });
        const [a, b] = await Promise.all([ai.decisionModels(), ai.decisionModels()]);
        assert.strictEqual(calls.length, 1, 'two reads at once ask AI once');
        assert.strictEqual(a, b);
        assert.strictEqual(geminiFacts(a).price, '$0.25 per 1M input tokens. Output is free.');
        assert.strictEqual(geminiFacts(a).now, "Right now Google's Decisions API is answering.");
        // AI goes away and the clock moves past five minutes: the last list, said to be the last known one.
        fail = true; clock += 6 * 60_000;
        const old = await ai.decisionModels();
        await new Promise((r) => setTimeout(r, 20));
        assert.strictEqual(old.stale, true, 'marked stale');
        const facts = geminiFacts(old);
        assert.ok(facts.price.startsWith('$0.25 per 1M input tokens.') && facts.price.includes('Last known price'), facts.price);
        assert.strictEqual(facts.now, '', 'a stale list says nothing about now');
    });

    await check('a body without a list, a missing entry, a free or bad price: never a price, never free', async () => {
        const config = { ai: { url: 'http://ai.test', timeoutMs: 30_000, audience: 'ai', scope: '' }, oauth: {}, networkInternalUrl: 'http://network.test' };
        const ai = createAi({ config, fetchImpl: async () => json({ models: 'nope' }), log: { warn() {} } });
        const bad = await ai.decisionModels();
        assert.strictEqual(bad.unavailable, true, 'a list that is not a list is unavailable');
        assert.ok(geminiFacts(bad).price.startsWith('Not available'));
        assert.ok(geminiFacts(null).price.startsWith('Not available'));
        assert.ok(geminiFacts({ models: [] }).price.startsWith('Not available'), 'no Google entry');
        assert.ok(geminiFacts({ unavailable: true, models: [gemini()] }).price.startsWith('Not available'), 'unavailable wins over a list');
        for (const v of [null, 'abc', -1, true, '']) {
            const p = geminiFacts({ models: [gemini({ price_in_per_mtok: v })] }).price;
            assert.strictEqual(p, 'No price published.', `price ${JSON.stringify(v)}`);
        }
        assert.strictEqual(geminiFacts({ models: [gemini({ price_in_per_mtok: 0.1, price_out_per_mtok: 0.4 })] }).price, '$0.10 per 1M input tokens. $0.40 per 1M output tokens.');
        assert.strictEqual(geminiFacts({ models: [gemini({ price_in_per_mtok: 0.035, price_out_per_mtok: null })] }).price, '$0.035 per 1M input tokens.');
        assert.strictEqual(geminiFacts({ models: [gemini({ available: undefined })] }).now, '', 'unknown availability says nothing');
    });
    await check('a blank, a list, an object or a hex string from AI is not a price, and not free', async () => {
        // Number(' ') and Number([]) are 0 and Number('0x10') is 16: each once showed as a price ($0.00, read as free, or $16).
        for (const v of [' ', '\t', [], [0.1], {}, '0x10', '1e2', '0.1abc', '0b1', 'Infinity', '-0.1']) {
            const p = geminiFacts({ models: [gemini({ price_in_per_mtok: v })] }).price;
            assert.strictEqual(p, 'No price published.', `price ${JSON.stringify(v)}`);
            const out = geminiFacts({ models: [gemini({ price_in_per_mtok: 0.1, price_out_per_mtok: v })] }).price;
            assert.strictEqual(out, '$0.10 per 1M input tokens.', `output price ${JSON.stringify(v)} says nothing`);
        }
        // Through the real client and the page: AI answering a blank price shows no number at all.
        const config = { ai: { url: 'http://ai.test', timeoutMs: 30_000, audience: 'ai', scope: '' }, oauth: {}, networkInternalUrl: 'http://network.test' };
        const ai = createAi({ config, fetchImpl: async () => json({ models: [gemini({ price_in_per_mtok: ' ', price_out_per_mtok: [] })] }), log: { warn() {} } });
        const html = decisionsPage({ models: await ai.decisionModels() });
        assert.ok(html.includes('No price published.'), 'said plainly');
        assert.ok(!/\$\d[\d.]* per 1M/.test(html) && !html.includes('Output is free'), 'no $0.00 and no free output');
        // A number AI sends as a decimal string still reads.
        assert.strictEqual(geminiFacts({ models: [gemini({ price_in_per_mtok: '0.10', price_out_per_mtok: '0' })] }).price, '$0.10 per 1M input tokens. Output is free.');
    });
    done();
})();
