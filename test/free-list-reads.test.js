'use strict';
/**
 * The reads behind the first call and the dashboard's "Free now" card never hold a page (12-28, #680).
 *
 * - AI's keyless list (GET /v1/models?available=1) that is slow or hung: a page waits for it a moment at most, then
 *   says the list was not read, and the read lands behind it for the next page. A catalog kept from disk answers at
 *   once, and the free list must not make the same page wait AI's whole timeout (the 11-15 restart).
 * - A failed read is tried again after a minute, not on every page: AI limits its keyless list per address, and all
 *   of Exchange's reads come from one address, so a retry on every view would keep it refused.
 * - Billing's public rates, failed or hung, are read again after a minute, not on every dashboard view.
 * - A model's own page names its call "free now" only when AI's live list says so, like every other page.
 */
const assert = require('node:assert/strict');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const firstCall = require('../server/views/first-call');
const { createAi } = require('../server/ai');
const { createBilling } = require('../server/billing');

// A plain answer whose body is read in one microtask, so one setImmediate lets a read behind the page finish.
const json = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body), json: async () => body });
const LIST = { object: 'list', data: [{ id: 'local2/llama-3.2-1b-instruct', type: 'chat', availability: 'available', free: true }] };
const aiConfig = (over = {}) => {
    const config = require('../server/config').load({ NODE_ENV: 'test', OV_AI_URL: 'http://ai.test' });
    Object.assign(config.ai, { cacheFile: '', timeoutMs: 4000, freeWaitMs: 20 }, over);
    return config;
};
/** A fetch that answers only when the test says so, or when its signal gives up. */
function heldFetch() {
    const held = [];
    const fetchImpl = (url, o) => new Promise((resolve, reject) => {
        held.push({ url: String(url), resolve });
        if (o && o.signal) o.signal.addEventListener('abort', () => reject(o.signal.reason || new Error('aborted')), { once: true });
    });
    return { held, fetchImpl };
}

(async () => {
    // AbortSignal.timeout does not hold the process open: this does, so a page that waits on a hung read is seen waiting.
    const alive = setInterval(() => {}, 1000);
    await check('a hung list: the page waits a moment, not AI’s timeout, and the read lands for the next page', async () => {
        const { held, fetchImpl } = heldFetch();
        const ai = createAi({ config: aiConfig(), fetchImpl, log: { warn() {} } });
        const started = Date.now();
        const first = await ai.freeModels();
        assert.ok(Date.now() - started < 2000, `the page waited ${Date.now() - started} ms for the list`);
        assert.equal(first.known, false, 'not read yet: unknown, never "none free"');
        assert.equal(held.length, 1);
        const again = await ai.freeModels();
        assert.equal(again.known, false);
        assert.equal(held.length, 1, 'two pages share the one read in flight');
        held[0].resolve(json(LIST));
        await new Promise((r) => setImmediate(r));
        assert.deepEqual({ ...(await ai.freeModels()) }, { known: true, ids: ['local2/llama-3.2-1b-instruct'] }, 'the late answer serves the next page');
    });

    await check('a failed list is read again after a minute, not on every page', async () => {
        let t = 1_000_000;
        let calls = 0;
        let answer = () => json({ error: { message: 'rate limit' } }, 429);
        const ai = createAi({ config: aiConfig(), fetchImpl: async () => { calls += 1; return answer(); }, log: { warn() {} }, now: () => t });
        for (let i = 0; i < 5; i += 1) assert.equal((await ai.freeModels()).known, false);
        assert.equal(calls, 1, 'one read for five pages within the minute');
        t += 61_000;
        answer = () => json(LIST);
        assert.equal((await ai.freeModels()).known, true, 'a minute on, it is read again');
        assert.equal(calls, 2);
        // A good copy whose refresh fails: unknown from then on (never the old copy), and not read on every page.
        t += 61_000;
        answer = () => json({ error: 'down' }, 503);
        await ai.freeModels();
        await new Promise((r) => setImmediate(r));
        const after = calls;
        for (let i = 0; i < 5; i += 1) assert.equal((await ai.freeModels()).known, false, 'a failed refresh is unknown');
        assert.equal(calls, after, 'no read on every page after the failed refresh');
        t += 61_000;
        answer = () => json(LIST);
        assert.equal((await ai.freeModels()).known, true);
    });

    await check('Billing failed or hung: read again after a minute, not on every dashboard view', async () => {
        let t = 5_000_000;
        let calls = 0;
        let answer = () => json({}, 502);
        const b = createBilling({ config: { billing: { url: 'http://billing.test', timeoutMs: 1000 } }, fetchImpl: async () => { calls += 1; return answer(); }, now: () => t });
        for (let i = 0; i < 4; i += 1) assert.equal(await b.payments(), null, 'unknown says nothing');
        assert.equal(calls, 1, 'one read for four views within the minute');
        t += 61_000;
        answer = () => json({ payments: { open: false, title: 'Closed', message: 'Not yet.' } });
        assert.deepEqual(await b.payments(), { open: false, title: 'Closed', message: 'Not yet.' });
        assert.equal(calls, 2);
    });

    const ai = createFakeAi();
    const own = {
        slug: 'qwen/qwen2.5-0.5b-instruct', canonical: 'qwen/qwen2.5-0.5b-instruct', name: 'Qwen2.5 0.5B Instruct', family: 'Qwen',
        variant: null, uncensored: false, type: 'chat', context: 32768, max_output: 4096,
        capabilities: { tools: false, json: false, vision: false, stream: true }, modalities: ['text'], description: null,
        requests_7d: 1, requests_today: 0, community: false,
        offers: [{
            provider: 'local', provider_name: 'Local model', model: 'qwen2.5-0.5b-instruct', kind: 'chat', id: null,
            trust: 'first-party', access: 'OWN_DEPLOYMENT', free: false, free_tier: false, free_now: false, status: 'up',
            price: { in: 0, out: 0, cached: null, per: '1M tokens', currency: 'USD' },
            speed: { p50_ms: 300, p95_ms: 900 }, uptime: 0.99, requests_7d: 1, requests_today: 0, data_policy: null, updated_at: null,
        }],
    };
    ai.catalogData.models.push(own);
    const t = await boot({ ai, billing: { payments: async () => null } });
    try {
        await check('a model page calls its own model free now only when the live list says so', async () => {
            const path = '/m/qwen/qwen2.5-0.5b-instruct';
            Object.assign(ai.freeData, { known: true, ids: ['local/qwen2.5-0.5b-instruct'] });
            const listed = await t.get(path);
            assert.equal(listed.status, 200, listed.text);
            assert.ok(listed.text.includes('id="model-curl"') && listed.text.includes('local/qwen2.5-0.5b-instruct</code>, which the list marks free now'));

            Object.assign(ai.freeData, { known: true, ids: [] });
            const none = await t.get(path);
            assert.ok(!none.text.includes('which the list marks free now'), 'not "free now" when the list names none');
            assert.ok(!none.text.includes('id="model-curl"'), 'no call to copy');
            assert.ok(none.text.includes(firstCall.NONE_SENTENCE));

            Object.assign(ai.freeData, { known: false, ids: [] });
            const unknown = await t.get(path);
            assert.ok(!unknown.text.includes('which the list marks free now'), 'not "free now" when the list was not read');
            assert.ok(unknown.text.includes(firstCall.UNKNOWN_SENTENCE));

            Object.assign(ai.freeData, { known: true, ids: ['local2/llama-3.2-1b-instruct'] });
            const other = await t.get(path);
            assert.ok(other.text.includes('local2/llama-3.2-1b-instruct</code>, which the list marks free now'), 'the model the list names instead');
            assert.ok(!other.text.includes('"model":"local/qwen2.5-0.5b-instruct"'));
        });
    } finally {
        Object.assign(ai.freeData, { known: true, ids: ['local2/llama-3.2-1b-instruct'] });
        await t.close();
    }
    clearInterval(alive);
    done();
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
