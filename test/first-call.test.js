'use strict';
/**
 * The first call a person copies works, free (12-28, after OpenVibe.AI #1228 and #1240): the quickstart, the API page, a
 * new key's page, the home and llms.txt name the model AI's live list marks free (ai.freeModels), say it is
 * small, free, one call at a time and 429 with Retry-After when busy, and name GET /v1/models?available=1 and the 404
 * model_not_found. A paid model's page says paying is not open yet instead of an example that ends in 402, and a
 * price of 0 reads "Free".
 */
const assert = require('node:assert/strict');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const firstCall = require('../server/views/first-call');

const FREE_IN_CATALOG = 'local/qwen2.5-0.5b-instruct';
const ownFreeModel = {
    slug: 'qwen/qwen2.5-0.5b-instruct', canonical: 'qwen/qwen2.5-0.5b-instruct', name: 'Qwen2.5 0.5B Instruct', family: 'Qwen',
    variant: null, uncensored: false, type: 'chat', context: 32768, max_output: 4096,
    capabilities: { tools: false, json: false, vision: false, stream: true }, modalities: ['text'], description: null,
    requests_7d: 1, requests_today: 0, community: false,
    offers: [{
        provider: 'local', provider_name: 'Local model (OpenAI-compatible server on this host)', model: 'qwen2.5-0.5b-instruct', kind: 'chat', id: null,
        trust: 'first-party', access: 'OWN_DEPLOYMENT', free: false, free_tier: false, free_now: false, status: 'up',
        price: { in: 0, out: 0, cached: null, per: '1M tokens', currency: 'USD' },
        speed: { p50_ms: 300, p95_ms: 900 }, uptime: 0.99, requests_7d: 1, requests_today: 0, data_policy: null, updated_at: null,
    }],
};

/** The text a snippet's copy button copies: the whole <pre> with this id, unescaped. */
function snippetText(html, id) {
    const m = html.match(new RegExp(`<pre tabindex="0" id="${id}"><code>([\\s\\S]*?)</code></pre>`));
    assert.ok(m, `the snippet ${id} is there`);
    return m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function saysTheFreeRules(text, id) {
    assert.ok(text.includes(`${id} is small and free`), 'small and free');
    assert.ok(text.includes('one call at a time per key'), 'one call at a time per key');
    assert.ok(text.includes('429 with Retry-After'), '429 with Retry-After when busy');
    assert.ok(text.includes('GET /v1/models?available=1'), 'where to see what is there');
    assert.ok(text.includes('404 model_not_found'), 'what an unknown model answers');
}

(async () => {
    const calls = [];
    const ai = {
        ...createFakeAi(),
        meRequest: async (token, path, options) => {
            calls.push({ path, options });
            return options?.method === 'POST'
                ? { secret: 'fixture-only', key: { name: options.body.name, allowed_models: options.body.allowed_models } }
                : { keys: [] };
        },
    };
    const FREE = ai.freeData.ids[0];
    const t = await boot({ ai });
    try {
        await check('the free model is the first the live list marks free; a catalog model is free on its page only from our own node at price 0', async () => {
            assert.equal(firstCall.freeModel(await ai.freeModels()), FREE);
            assert.equal(firstCall.freeModel({ known: true, ids: [] }), null, 'none free: no model is named');
            assert.equal(firstCall.freeModel(firstCall.UNKNOWN), null, 'the list not read: no model is named');
            assert.equal(firstCall.freeModel({ known: true, ids: ['not an id'] }), null);
            const offer = ownFreeModel.offers[0];
            const one = (o) => firstCall.freeIdOfModel({ ...ownFreeModel, offers: [{ ...offer, ...o }] });
            assert.equal(one({}), FREE_IN_CATALOG);
            assert.equal(one({ trust: 'community' }), null, 'a community machine is not our own node');
            assert.equal(one({ price: { in: 0.1, out: 0.2 } }), null, 'a priced offer is not free');
            assert.equal(one({ status: 'down' }), null, 'a down offer does not answer');
            assert.equal(one({ access: 'AUTHORIZED_WHOLESALE' }), null, 'a resold offer needs Balance');
            assert.equal(one({ on_our_gpus: true }), null, 'a rented GPU is not the free node');
            assert.equal(firstCall.freeIdOfModel({ ...ownFreeModel, uncensored: true }), null, 'never an 18+ model');
            assert.equal(firstCall.freeIdOfModel({ ...ownFreeModel, type: 'embedding' }), null, 'only a chat model');
        });

        await check('/start: the first example in curl, Python and JavaScript uses the free model, and says its rules', async () => {
            const r = await t.get('/start');
            assert.equal(r.status, 200, r.text);
            const id = FREE;
            const curl = snippetText(r.text, 'start-curl');
            assert.ok(curl.startsWith('curl https://api.openvibe.exchange/v1/chat/completions'), 'the copy button copies the command from its start');
            assert.ok(curl.includes(`"model":"${id}"`) && curl.trim().endsWith("}'"), 'and to its end');
            assert.ok(snippetText(r.text, 'start-python').includes(`model='${id}'`), 'Python');
            assert.ok(snippetText(r.text, 'start-node').includes(`model: '${id}'`), 'JavaScript');
            assert.ok(!r.text.includes('&quot;model&quot;:&quot;openvibe/auto&quot;'), 'no example that ends in 402');
            saysTheFreeRules(r.text, id);
        });

        await check('/api and the home: the first curl is the free one', async () => {
            const api = await t.get('/api');
            assert.equal(api.status, 200, api.text);
            assert.ok(snippetText(api.text, 'api-curl').includes(`"model":"${FREE}"`));
            assert.ok(snippetText(api.text, 'api-python').includes(FREE) && snippetText(api.text, 'api-node').includes(FREE));
            saysTheFreeRules(api.text, FREE);
            const home = await t.get('/');
            assert.ok(snippetText(home.text, 'platform-curl').includes(`"model":"${FREE}"`));
        });

        await check('home-shows-first-call-notices: the home card says the same rules as every other page that shows the call', async () => {
            const home = await t.get('/');
            assert.equal(home.status, 200, home.text);
            const card = home.text.match(/<div class="xh-code">[\s\S]*?<div class="xh-code-notes">([\s\S]*?)<\/div><\/div>/);
            assert.ok(card, 'the notes sit inside the first-call card');
            saysTheFreeRules(card[1], FREE);
        });

        await check('a paid model’s page says paying is not open yet, and its example is the free one', async () => {
            const r = await t.get('/m/deepseek/deepseek-chat');
            assert.equal(r.status, 200, r.text);
            assert.ok(r.text.includes('Paying from Balance is not open yet, so a key cannot call this model for now.'));
            assert.ok(r.text.includes('<code>deepseek/deepseek-chat@v1</code>'), 'its id is still named');
            const curl = snippetText(r.text, 'model-curl');
            assert.ok(curl.includes(`"model":"${FREE}"`) && !curl.includes('deepseek'), 'no example that ends in 402');
            assert.ok(!/\b20\d\d-\d\d-\d\d\b[^<]*open/.test(r.text), 'no date promised');
        });

        await check('a new key’s page: the first call with the free model, and a model list that leaves it out is said', async () => {
            const user = t.network.addUser('first-caller');
            const r = await t.get('/dashboard/keys', { as: user, form: { name: 'First', monthly_cap_usd: '0', allowed_models: '' } });
            assert.equal(r.status, 200, r.text);
            assert.ok(r.text.includes('Copy your key now') && r.text.includes('Your first call'));
            assert.ok(snippetText(r.text, 'key-curl').includes(`"model":"${FREE}"`));
            saysTheFreeRules(r.text, FREE);
            assert.ok(!r.text.includes('cannot make this call'));
            const narrow = await t.get('/dashboard/keys', { as: user, form: { name: 'Narrow', monthly_cap_usd: '5', allowed_models: 'deepseek/deepseek-chat' } });
            assert.ok(narrow.text.includes('it cannot make this call'));
        });

        await check('llms.txt names the free model, its rules, the list of what answers and the 404', async () => {
            const r = await t.get('/llms.txt');
            assert.equal(r.status, 200);
            assert.ok(r.text.includes(`The first call to make with a key: model ${FREE}.`));
            saysTheFreeRules(r.text, FREE);
            assert.ok(r.text.includes('paying from Balance is not open yet'));
        });

        await check('with another model free in the live list: every page names it, and a free model’s own page says "Free"', async () => {
            ai.freeData.ids = [FREE_IN_CATALOG];
            for (const [path, id] of [['/start', 'start-curl'], ['/api', 'api-curl'], ['/', 'platform-curl'], ['/m/deepseek/deepseek-chat', 'model-curl']]) {
                const r = await t.get(path);
                assert.ok(snippetText(r.text, id).includes(`"model":"${FREE_IN_CATALOG}"`), `${path} reads the live list`);
            }
            assert.ok((await t.get('/llms.txt')).text.includes(`model ${FREE_IN_CATALOG}.`));
            const user = t.network.addUser('first-caller-2');
            const key = await t.get('/dashboard/keys', { as: user, form: { name: 'Second', monthly_cap_usd: '0', allowed_models: '' } });
            assert.ok(snippetText(key.text, 'key-curl').includes(FREE_IN_CATALOG));
            (await ai.catalog()).models.push(ownFreeModel);
            const page = await t.get('/m/qwen/qwen2.5-0.5b-instruct');
            assert.equal(page.status, 200, page.text);
            assert.ok(page.text.includes('<b>Free</b>'), 'price 0 reads Free');
            assert.ok(!page.text.includes('<b>$0</b>'));
            assert.ok(!page.text.includes('Paying from Balance is not open yet'), 'a free model is not called paid');
            assert.ok(snippetText(page.text, 'model-curl').includes(`"model":"${FREE_IN_CATALOG}"`));
            ai.freeData.ids = [FREE];
        });
    } finally {
        await t.close();
    }
    done();
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
