'use strict';
/**
 * The list of models needs no key (12-28, after OpenVibe.AI #1240). /api, /start and llms.txt start with it (one curl
 * line that works pasted), then a key, then a first call on the model AI's live list marks free now; with none free,
 * or the list not read, they say so and show no call. The dashboard says beside the keys which models are free now,
 * that payments are closed in Billing's own words, and the list's address, with nothing that sells. /openapi.json says
 * the list needs no key. The reads: AI's GET /v1/models?available=1 with no key, and Billing's public /api/v1/rates.
 */
const assert = require('node:assert/strict');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const firstCall = require('../server/views/first-call');
const { createAi } = require('../server/ai');
const { createBilling } = require('../server/billing');

const LIST = "curl 'https://api.openvibe.exchange/v1/models?available=1'";
const WORDS = { open: false, title: 'We’re not taking your money yet', message: 'OpenVibe is open source and still being built. We’ll turn payments on when it’s worth paying for.' };
const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const snippet = (html, id) => {
    const m = html.match(new RegExp(`<pre tabindex="0" id="${id}"><code>([\\s\\S]*?)</code></pre>`));
    return m ? unescape(m[1]) : null;
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

(async () => {
    const ai = { ...createFakeAi(), meRequest: async (_t, _p, o) => (o?.method === 'POST' ? { secret: 'fixture-only', key: { name: o.body.name, allowed_models: [] } } : { keys: [] }) };
    let payments = WORDS;
    const billing = { payments: async () => payments };
    const FREE = ai.freeData.ids[0];
    const t = await boot({ ai, billing, openapiFetch: async () => { throw new Error('the API host is down'); } });
    try {
        await check('/api and /start: the list first, with no key, then a key, then the free call', async () => {
            for (const [path, prefix] of [['/api', 'api'], ['/start', 'start']]) {
                const r = await t.get(path);
                assert.equal(r.status, 200, r.text);
                assert.equal(snippet(r.text, `${prefix}-list`), LIST, `${path}: the list is one line that works pasted`);
                const list = r.text.indexOf(`id="${prefix}-list"`);
                const key = r.text.indexOf('<b>Make a key</b>');
                const call = r.text.indexOf(`id="${prefix}-curl"`);
                assert.ok(list > 0 && list < key && key < call, `${path}: list, then key, then call`);
                assert.ok(r.text.includes('The list of models needs no key.'), path);
                assert.ok(snippet(r.text, `${prefix}-curl`).includes(`"model":"${FREE}"`), `${path}: the model the list marks free`);
            }
            const start = await t.get('/start');
            assert.ok(start.text.includes('<li><strong>See the models</strong>, no key needed'), 'the four steps start with the list');
        });

        await check('home-list-first-when-populated: with a model free now, the home shows the list, no key needed, before the call', async () => {
            const r = await t.get('/');
            assert.equal(r.status, 200, r.text);
            assert.equal(snippet(r.text, 'platform-list'), LIST, 'the list is one line that works pasted');
            assert.ok(r.text.includes('The models, no key needed'), 'the list says it needs no key');
            assert.ok(r.text.includes('The list of models needs no key.'), 'and what free: true marks');
            assert.ok(snippet(r.text, 'platform-curl').includes(`"model":"${FREE}"`), 'the call names the model the list marks free');
            const list = r.text.indexOf('id="platform-list"');
            const call = r.text.indexOf('id="platform-curl"');
            assert.ok(list > 0 && list < call, 'the list comes before the call');
            assert.ok(!r.text.includes(firstCall.NONE_SENTENCE) && !r.text.includes(firstCall.UNKNOWN_SENTENCE), 'a free model: no none-free sentence');
        });

        await check('llms.txt: the list without a key, then a key, then the free call', async () => {
            const r = await t.get('/llms.txt');
            const list = r.text.indexOf(`First, the list of models, no key needed: ${LIST}`);
            const key = r.text.indexOf('Then make a key at https://openvibe.exchange/dashboard/keys.');
            const call = r.text.indexOf(`The first call to make with a key: model ${FREE}.`);
            assert.ok(list > 0 && list < key && key < call, r.text.slice(0, 1200));
        });

        await check('no model free now: every page says so and shows no call; the list not read: said too', async () => {
            ai.freeData.ids = [];
            for (const [path, prefix] of [['/api', 'api'], ['/start', 'start'], ['/', 'platform']]) {
                const r = await t.get(path);
                assert.ok(r.text.includes(firstCall.NONE_SENTENCE), `${path} says none is free`);
                assert.equal(snippet(r.text, `${prefix}-curl`), null, `${path}: no call to copy`);
                assert.ok(r.text.includes('v1/models?available=1'), `${path}: the list is still there`);
            }
            assert.ok((await t.get('/llms.txt')).text.includes(firstCall.NONE_SENTENCE));
            assert.ok(!(await t.get('/llms.txt')).text.includes('The first call to make with a key'));
            ai.freeData.known = false;
            assert.ok((await t.get('/api')).text.includes(firstCall.UNKNOWN_SENTENCE));
            assert.ok((await t.get('/start')).text.includes(firstCall.UNKNOWN_SENTENCE));
            Object.assign(ai.freeData, { known: true, ids: [FREE] });
        });

        await check('the dashboard: free now beside the keys, Billing’s words, the list; nothing that sells', async () => {
            const user = t.network.addUser('free-now');
            const r = await t.get('/dashboard/keys', { as: user });
            assert.equal(r.status, 200, r.text);
            const card = (r.text.match(/<section class="xd-card" id="free-now">([\s\S]*?)<\/section>/) || [])[1];
            assert.ok(card, 'the card is on the keys page');
            assert.ok(r.text.indexOf('Your keys') < r.text.indexOf('id="free-now"') && r.text.indexOf('id="free-now"') < r.text.indexOf('id="new"'), 'beside the keys');
            assert.ok(card.includes(`at no cost now: <code>${FREE}</code>.`), 'the free model, from the live list');
            assert.ok(unescape(card).includes(`<strong>${WORDS.title}</strong><br>${WORDS.message}`), 'Billing’s own sentence');
            assert.equal(snippet(r.text, 'free-list'), LIST, 'the list’s address');
            assert.ok(!/\b(buy|top up|top-up|purchase|upgrade|checkout|add funds)\b/i.test(card), 'no offer to buy');
            assert.ok(!/\$\d/.test(card), 'no price');
            payments = null;
            const unknown = await t.get('/dashboard/keys', { as: user });
            assert.ok(!unknown.text.includes(WORDS.title), 'Billing not read: nothing said about payments');
            payments = { open: true };
            assert.ok(!(await t.get('/dashboard/keys', { as: user })).text.includes(WORDS.title), 'open: no closed sentence');
            ai.freeData.ids = [];
            assert.ok((await t.get('/dashboard/keys', { as: user })).text.includes(firstCall.NONE_SENTENCE));
            ai.freeData.ids = [FREE];
            payments = WORDS;
        });

        await check('/openapi.json says the list needs no key, even when the API host cannot be read', async () => {
            const r = await t.get('/openapi.json');
            assert.equal(r.status, 200);
            const get = JSON.parse(r.text).paths['/v1/models'].get;
            assert.ok(get.security.some((s) => Object.keys(s).length === 0), 'an empty requirement: no key');
            assert.ok(get.description.startsWith('No key needed.'));
        });
    } finally {
        await t.close();
    }

    await check('AI’s list is read with no key; free: true names the model; a failed read is unknown', async () => {
        const seen = [];
        let answer = json({ object: 'list', data: [
            { id: 'openvibe/auto', type: 'chat', availability: 'available', free: false },
            { id: 'local2/llama-3.2-1b-instruct', type: 'chat', availability: 'available', free: true },
            { id: 'local2/embed', type: 'embedding', availability: 'available', free: true },
        ] });
        const config = require('../server/config').load({ NODE_ENV: 'test', OV_AI_URL: 'http://ai.test' });
        const client = createAi({ config, fetchImpl: async (url, o) => { seen.push({ url: String(url), headers: o.headers }); return answer; }, log: { warn() {} } });
        assert.deepEqual({ ...(await client.freeModels()) }, { known: true, ids: ['local2/llama-3.2-1b-instruct'] });
        assert.equal(seen[0].url, 'http://ai.test/v1/models?available=1');
        assert.ok(!('Authorization' in seen[0].headers), 'no key is sent');
        const down = createAi({ config, fetchImpl: async () => json({ error: 'down' }, 503), log: { warn() {} } });
        assert.equal((await down.freeModels()).known, false);
        answer = null;
    });

    await check('Billing’s words are read from its public rates; an unreadable Billing is unknown', async () => {
        const config = { billing: { url: 'http://billing.test', timeoutMs: 1000 } };
        const seen = [];
        const b = createBilling({ config, fetchImpl: async (url) => { seen.push(String(url)); return json({ currency: 'USD', payments: WORDS }); } });
        assert.deepEqual(await b.payments(), WORDS);
        assert.equal(seen[0], 'http://billing.test/api/v1/rates');
        assert.equal((await createBilling({ config, fetchImpl: async () => json({}, 502) }).payments()), null);
    });
    done();
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
