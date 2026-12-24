'use strict';
/**
 * OpenVibe.Compare's Privacy column says what each company does with what you send, where AI's label was only
 * "anonymized": the company's own sentence (AI's list of AI companies, joined onto the catalog by server/ai.js
 * withSays), or that it was not read. Never the word "anonymized", never another company's sentence.
 *   node test/compare-company-says.test.js
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const { createFakeBench } = require('./helpers/bench');
const { withSays } = require('../server/ai');

const HOST = { 'x-forwarded-host': 'openvibe.compare' };
const ANTHROPIC = 'Keeps what you send for 30 days, and does not train on it.';
const DEEPSEEK = 'Keeps what you send, and trains on it. It keeps it in China.';
const COMMUNITY = 'A person’s machine on the network runs it and sees what you send.';

const offer = (provider, provider_name, extra = {}) => ({
    provider, provider_name, model: 'x', id: `${provider}/x@v1`, trust: 'third-party', access: 'RESELL', status: 'up',
    price: { in: 1, out: 2, cached: null, per: '1M tokens', currency: 'USD' }, speed: { p50_ms: 400, p95_ms: 900 }, uptime: 0.99,
    privacy: { label: 'anonymized', retention: null, training: null, region: null, known: true },
    data_policy: { trains: null }, updated_at: '2026-12-20T00:00:00.000Z', ...extra,
});
const model = (slug, name, offers) => ({
    slug, canonical: slug, name, family: 'Acme', kind: 'chat', context: 128000, max_output: 8000, open_weights: false,
    uncensored: false, capabilities: {}, modalities: ['text'], requests_7d: 10, requests_today: 1, offers,
});

(async () => {
    const ai = createFakeAi();
    // The catalog exactly as ai.catalog() hands it over: AI's body joined with AI's list of AI companies.
    const joined = withSays({ count: 6, families: [], generated_at: '2026-12-20T00:00:00.000Z', models: [
        model('acme/mixed', 'Acme Mixed', [
            offer('anthropic', 'Anthropic'),
            offer('deepseek', 'DeepSeek', { price: { in: 3, out: 4, cached: null } }),
            offer('nobody', 'A Company Not On The List', { price: { in: 5, out: 6, cached: null } }),
        ]),
        model('acme/one', 'Acme One', [offer('anthropic', 'Anthropic')]),
        model('acme/half', 'Acme Half', [offer('anthropic', 'Anthropic'), offer('nobody', 'A Company Not On The List')]),
        model('acme/unread', 'Acme Unread', [offer('nobody', 'A Company Not On The List')]),
        model('acme/private', 'Acme Private', [offer('priv', 'Private Co', { privacy: { label: 'private', known: true } })]),
    ] }, [
        { id: 'anthropic', company: 'Anthropic', says: ANTHROPIC },
        { id: 'deepseek', company: 'DeepSeek', says: DEEPSEEK },
    ]);
    // A community machine under a company name, carrying a sentence it must never show as that company's.
    joined.models.find((m) => m.slug === 'acme/unread').offers.push(offer('pool', 'Anthropic', { trust: 'community', company_says: COMMUNITY, price: { in: 9, out: 9, cached: null } }));
    // Community machines as AI's catalog carries them when the record's data policy names no trust (OpenVibe.AI
    // server/exchange/privacy.js labelFor): "anonymized" with no policy, "private" with retention none and no training.
    // A person's machine sees what you send whatever that label says (AI's own company list calls it community).
    joined.models.push(model('acme/pool', 'Acme Pool', [
        offer('pool-a', 'Pool A', { trust: 'community' }),
        offer('pool-b', 'Pool B', { trust: 'community', privacy: { label: 'private', retention: 'none', training: false, known: true }, data_policy: { trains: false, retention_days: 0 } }),
    ]));
    ai.catalogData.models = joined.models;
    ai.catalogData.count = joined.models.length;
    const t = await boot({ ai, bench: createFakeBench({ boards: {} }) });

    try {
        await check('the home column says the company sentence, never "anonymized"', async () => {
            const r = await t.get('/?family=Acme', { headers: HOST });
            assert.strictEqual(r.status, 200, r.text);
            assert.ok(!/anonymi[sz]ed/i.test(r.text), 'the raw label is gone');
            assert.strictEqual(r.text.split(ANTHROPIC).length - 1, 1, 'only the model whose every offer has that line says it');
            assert.ok(r.text.includes('Differs by company: see each offer'), 'companies that say different things are not merged into one');
            assert.ok(!r.text.includes(DEEPSEEK), 'one company\'s line is never the model\'s');
            assert.ok(r.text.includes('What it does with what you send: not read yet'), 'no line read says so');
            assert.ok(r.text.includes('>private<'), 'other labels stay');
        });

        await check('each offer on a model page says its own company\'s sentence', async () => {
            const r = await t.get('/models/acme/mixed', { headers: HOST });
            assert.strictEqual(r.status, 200, r.text);
            assert.ok(!/anonymi[sz]ed/i.test(r.text), 'the raw label is gone');
            assert.strictEqual(r.text.split(ANTHROPIC).length - 1, 1, 'Anthropic\'s offer, and no other');
            assert.strictEqual(r.text.split(DEEPSEEK).length - 1, 1, 'DeepSeek\'s offer, and no other');
            assert.ok(r.text.includes('What it does with what you send: not read yet'), 'the company with no line');
            const pool = await t.get('/models/acme/unread', { headers: HOST });
            assert.ok(!pool.text.includes(COMMUNITY) && !pool.text.includes(ANTHROPIC), 'a community machine never shows a company sentence');
        });

        await check('the API carries the sentence beside AI\'s label', async () => {
            const one = (await t.get('/api/v1/compare/ai/models/acme/mixed')).json();
            assert.deepStrictEqual(one.offers.map((o) => o.company_says), [ANTHROPIC, DEEPSEEK, null]);
            assert.strictEqual(one.model.privacy.says, null);
            assert.strictEqual(one.model.privacy.says_differs, true);
            const list = (await t.get('/api/v1/compare/ai/models?family=Acme')).json();
            const by = Object.fromEntries(list.models.map((m) => [m.slug, m.privacy]));
            assert.strictEqual(by['acme/one'].says, ANTHROPIC);
            assert.deepStrictEqual([by['acme/half'].says, by['acme/half'].says_differs], [null, true], 'one line read and one not is not that line');
            assert.deepStrictEqual([by['acme/unread'].says, by['acme/unread'].says_differs], [null, false]);
            const unread = (await t.get('/api/v1/compare/ai/models/acme/unread')).json();
            assert.deepStrictEqual(unread.offers.map((o) => o.company_says), [null, null], 'the community offer carries none');
        });
        await check('a community machine says community, never "not read yet" or "private"', async () => {
            const page = await t.get('/models/acme/pool', { headers: HOST });
            assert.strictEqual(page.status, 200, page.text);
            assert.ok(!page.text.includes('not read yet'), 'no company sentence is pending for a person\'s machine');
            assert.ok(!/>private</.test(page.text), 'a person\'s machine is never called private');
            assert.strictEqual((page.text.match(/>community</g) || []).length >= 2, true, 'each machine says community');
            const one = (await t.get('/api/v1/compare/ai/models/acme/pool')).json();
            assert.deepStrictEqual(one.offers.map((o) => o.privacy.label), ['community', 'community']);
            assert.deepStrictEqual([one.model.privacy.label, one.model.privacy.says, one.model.privacy.says_differs], ['community', null, false]);
            const home = await t.get('/?family=Acme&q=Pool', { headers: HOST });
            assert.ok(home.text.includes('Acme Pool') && !home.text.includes('not read yet'), 'the home row says community too');
            const mixed = (await t.get('/api/v1/compare/ai/models/acme/unread')).json();
            assert.deepStrictEqual(mixed.offers.map((o) => o.privacy.label), ['anonymized', 'community'], 'a company offer keeps AI\'s label');
        });
    } finally {
        await t.close();
    }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
