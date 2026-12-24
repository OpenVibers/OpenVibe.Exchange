'use strict';
// Where an offer's label was "Anonymized" it now says what its company does with what you send: the company's own
// sentence from OpenVibe.AI's GET /api/v1/ai-companies (`says`), read by server/ai.js beside the catalog and put on
// each offer as `company_says`. No list, or no line for that company, says "not read yet" and never another company's
// sentence; the list never makes a page wait once the catalog is cached; a list over a day old is not used.
//   node test/company-says.test.js
const assert = require('assert');
const { createAi, withSays } = require('../server/ai');
const { modelPage, modelsPage } = require('../server/views/exchange');

const ANTHROPIC = 'Keeps what you send for 30 days, and does not train on it.';
const DEEPSEEK = 'Keeps what you send, and trains on it. It keeps it in China.';
// Each company offer is one OpenVibe may sell (`access` as AI sends it; server/offer-rights.js), so the row's cheapest
// is Anthropic's, not the community pool's.
const offer = (provider, provider_name, extra = {}) => ({
    provider, provider_name, model: 'x', kind: 'chat', trust: 'first-party', access: 'AUTHORIZED_WHOLESALE', status: 'up', price: { in: 1, out: 2, cached: null },
    speed: { p50_ms: 400, p95_ms: 900, ttft_ms: null }, uptime: 0.99, error_rate: 0.01, privacy: { label: 'anonymized' }, data_policy: { trains: null }, ...extra,
});
const catalogBody = () => ({ count: 1, families: [], models: [{
    slug: 'org/model', name: 'Model', family: 'Claude', canonical: 'org/model', requests_7d: 5,
    offers: [
        offer('anthropic', 'Anthropic'),
        offer('deepseek', 'DeepSeek', { price: { in: 3, out: 4, cached: null }, data_policy: { anonymized: true } }),
        offer('nobody', 'A Company Not On The List', { price: { in: 5, out: 6, cached: null } }),
        offer('pool', 'Anthropic', { trust: 'community', price: { in: 7, out: 8, cached: null } }),
        offer('priv', 'Private Co', { privacy: { label: 'private' }, price: { in: 9, out: 9, cached: null } }),
    ],
}] });
const list = { companies: [
    { id: 'anthropic', company: 'Anthropic', says: ANTHROPIC },
    { id: 'deepseek', company: 'DeepSeek', says: DEEPSEEK },
    { id: 'community', company: 'Community machines', says: 'A person\'s machine on the network runs it and sees what you send.' },
] };
const answer = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body), json: async () => body, headers: { get: () => 'application/json' } });
const config = { ai: { url: 'http://ai.test', timeoutMs: 30_000, audience: 'ai', scope: '' }, oauth: {}, networkInternalUrl: 'http://network.test' };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// The model page's offers table, and its company's rules block (which repeats each offer's policy beside the rules).
const offersOf = (h) => h.slice(h.indexOf('id="offers"'), h.indexOf('id="rules"'));
const rulesOf = (h) => h.slice(h.indexOf('id="rules"'), h.indexOf('</section>', h.indexOf('id="rules"')));

(async () => {
    let clock = 1_000_000;
    const calls = [];
    let companies = () => answer(list);
    let hang = null;
    const fetchImpl = async (url) => {
        const u = String(url);
        calls.push(u.replace('http://ai.test', ''));
        if (u.endsWith('/api/v1/ai-companies')) { if (hang) await hang; return companies(); }
        if (u.includes('/exchange/catalog')) return answer(catalogBody());
        return answer({});
    };
    const ai = createAi({ config, fetchImpl, log: { warn() {} }, now: () => clock });

    // The first read waits for both, side by side; each offer carries its own company's sentence.
    let c = await ai.catalog();
    let [a, d, none, pool, priv] = c.models[0].offers;
    assert.deepStrictEqual([a.company_says, d.company_says], [ANTHROPIC, DEEPSEEK], 'matched by the name the catalog shows');
    assert.strictEqual(none.company_says, undefined, 'a company not on the list gets no sentence');
    assert.strictEqual(pool.company_says, undefined, 'a community machine is never a company line, even under a company name');
    assert.strictEqual(priv.company_says, undefined);

    // The model page and the model list: the sentence where "Anonymized" stood, as plain words, never a badge.
    const html = modelPage({ model: c.models[0], viewer: null });
    assert.ok(!/Anonymized/.test(html), 'the word is gone from the model page');
    assert.ok(html.includes(`<span>${ANTHROPIC}</span>`), 'Anthropic\'s offer says what Anthropic does');
    assert.ok(html.includes('<span>Keeps what you send, and trains on it. It keeps it in China.</span>'), 'DeepSeek\'s says what DeepSeek does');
    assert.ok(html.includes('What it does with what you send: not read yet'), 'an unknown company says it was not read');
    // The offers table and the company's rules beside it (each offer's own policy) each say it once.
    const anthropicIn = (h) => (h.match(new RegExp(ANTHROPIC.replace(/\./g, '\\.'), 'g')) || []).length;
    assert.deepStrictEqual([anthropicIn(offersOf(html)), anthropicIn(rulesOf(html))], [1, 1], 'no other offer borrows Anthropic\'s sentence');
    assert.match(html, /ovk-badge[^"]*"[^>]*>Private</, 'Private stays a label');
    const rows = modelsPage({ catalog: c });
    assert.ok(!/Anonymized/.test(rows) && rows.includes(ANTHROPIC), 'the model row says the cheapest offer\'s company sentence');
    // An offer OpenVibe may not sell (AI marks Anthropic's RESTRICTED) is never the row's cheapest: the row says the
    // cheapest sold offer's company sentence, DeepSeek's, and not Anthropic's.
    const restricted = { ...c, models: [{ ...c.models[0], offers: c.models[0].offers.map((o, i) => (i === 0 ? { ...o, access: 'RESTRICTED' } : o)) }] };
    const unsold = modelsPage({ catalog: restricted }).match(/<li class="ex-mrow">[\s\S]*?<\/li>/)[0];
    assert.ok(unsold.includes(DEEPSEEK) && !unsold.includes(ANTHROPIC), 'the row says the cheapest sold offer\'s company sentence');

    // Fresh within the hour: the list is not asked again.
    const asked = () => calls.filter((u) => u === '/api/v1/ai-companies').length;
    clock += 30 * 60_000; await ai.catalog();
    assert.strictEqual(asked(), 1, 'one read an hour');

    // Past the hour with AI hung on the list: the page does not wait, and keeps the last good list.
    clock += 31 * 60_000;
    let release; hang = new Promise((r) => { release = r; });
    const t0 = Date.now();
    c = await ai.catalog();
    assert.ok(Date.now() - t0 < 200, 'no wait for the list once the catalog is cached');
    assert.strictEqual(c.models[0].offers[0].company_says, ANTHROPIC, 'the last good list meanwhile');
    await Promise.all([ai.catalog(), ai.catalog()]);
    assert.strictEqual(asked(), 2, 'one refresh at a time, however many reads');

    // The refresh fails (503): the last good list stays, and it is not asked again within the minute.
    companies = () => answer({ code: 'ai.companies_unavailable' }, 503);
    release(); hang = null; await pause(10);
    await ai.catalog(); await ai.catalog();
    assert.strictEqual(asked(), 2, 'a failed read is not retried on every page');
    assert.strictEqual((await ai.catalog()).models[0].offers[0].company_says, ANTHROPIC, 'a failed refresh keeps the last good list');

    // A day on with AI still failing: the list is too old to stand as today's facts; the page says not read.
    clock += 24 * 3_600_000;
    c = await ai.catalog();
    assert.strictEqual(c.models[0].offers[0].company_says, undefined, 'a list over a day old is not used');
    const old = modelPage({ model: c.models[0], viewer: null });
    assert.ok(!/Anonymized/.test(old) && !old.includes(ANTHROPIC), 'no sentence and no "Anonymized"');
    assert.strictEqual((offersOf(old).match(/not read yet/g) || []).length, 3, 'every company offer says it was not read');

    // An AI without the list (404, an older release) and a list that is not a list: no sentences, the catalog intact.
    for (const bad of [() => answer({ title: 'Not found' }, 404), () => answer({ companies: 'everyone' })]) {
        const fresh = createAi({ config, fetchImpl: async (url) => (String(url).endsWith('/ai-companies') ? bad() : answer(catalogBody())), log: { warn() {} } });
        const cat = await fresh.catalog();
        assert.strictEqual(cat.models[0].offers.length, 5, 'the catalog is served');
        assert.ok(cat.models[0].offers.every((o) => o.company_says === undefined), 'a failed list is no sentence, never an empty "nobody"');
    }

    // AI names each company from the upstream the catalog shows (OpenVibe.AI server/companies.js): Gemini is "Google",
    // a Mistral record is "Mistral AI", and a trailing "(…)" is not part of the name. Each offer finds its own line.
    {
        const G = 'Keeps what you send for 55 days, and trains on it.';
        const OR = 'We don\'t know if it keeps what you send or trains on it.';
        const M = 'Keeps what you send for 30 days, and does not train on it.';
        const names = [{ id: 'google', company: 'Google', says: G }, { id: 'openrouter', company: 'OpenRouter', says: OR }, { id: 'mistral-ai', company: 'Mistral AI', says: M }];
        const cat = { models: [{ offers: [offer('gemini', 'Google Gemini'), offer('google', 'Google Gemini'), offer('openrouter', 'OpenRouter (the last fallback)'), offer('mistral', 'Mistral'), offer('acme', 'Acme (Google)')] }] };
        const said = withSays(cat, names).models[0].offers.map((o) => o.company_says);
        assert.deepStrictEqual(said, [G, G, OR, M, undefined], 'each offer takes the line AI keeps for its company, and Acme borrows none');
    }

    // The catalog's first read never waits for the list: AI hung on it, the catalog answers as soon as AI's catalog does.
    {
        let let_go;
        const hung = new Promise((r) => { let_go = r; });
        const cold = createAi({ config, log: { warn() {} }, fetchImpl: async (url) => (String(url).endsWith('/ai-companies') ? (await hung, answer(list)) : answer(catalogBody())) });
        const turns = (async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r)); return 'waited'; })();
        const first = await Promise.race([cold.catalog(), turns]);
        assert.notStrictEqual(first, 'waited', 'a hung company list does not hold the first catalog read');
        assert.ok(first.models[0].offers.every((o) => o.company_says === undefined), 'meanwhile not read yet');
        let_go();
        await cold.catalog();
        for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
        assert.strictEqual((await cold.catalog()).models[0].offers[0].company_says, ANTHROPIC, 'the list joins once it is read');
    }

    // A line that promises more than the offer's own policy says now (the list is kept an hour, the catalog thirty
    // seconds) is not used: the company began to train, keeps longer, keeps where the line does not say, or keeps at all.
    {
        let time = 5_000_000;
        let policy = { trains: false, retention_days: 30, region: 'us', anonymized: true };
        const line = { id: 'anthropic', company: 'Anthropic', says: ANTHROPIC, keeps: { answer: 'yes', days: 30 }, trains: { answer: 'no' }, region: 'us' };
        const nothing = { id: 'deepseek', company: 'DeepSeek', says: 'Keeps nothing you send, and does not train on it.', keeps: { answer: 'no', days: 0 }, trains: { answer: 'no' }, region: null };
        const live = createAi({ config, log: { warn() {} }, now: () => time, fetchImpl: async (url) => (String(url).endsWith('/ai-companies')
            ? answer({ companies: [line, nothing] })
            : answer({ models: [{ slug: 'a/b', name: 'B', offers: [offer('anthropic', 'Anthropic', { data_policy: policy }), offer('deepseek', 'DeepSeek', { data_policy: { trains: false, retention_days: 0, retention: 'none' } })] }] })) });
        const says = async () => { time += 60_000; await live.catalog(); for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); return (await live.catalog()).models[0].offers.map((o) => o.company_says); };
        assert.deepStrictEqual(await says(), [ANTHROPIC, nothing.says], 'a line that matches the offer stands');
        for (const [now, why] of [
            [{ trains: true, retention_days: 30, region: 'us', anonymized: true }, 'it trains now'],
            [{ trains: false, retention_days: 365, region: 'us', anonymized: true }, 'it keeps a year now'],
            [{ trains: false, retention_days: 30, region: 'china', anonymized: true }, 'it keeps it in China now'],
        ]) {
            policy = now;
            const [a] = await says();
            assert.strictEqual(a, undefined, `no "${ANTHROPIC}" when ${why}`);
            const html = modelPage({ model: (await live.catalog()).models[0], viewer: null });
            assert.ok(!html.includes(ANTHROPIC) && html.includes('What it does with what you send: not read yet'), `the page says not read when ${why}`);
        }
        const kept = withSays({ models: [{ offers: [offer('deepseek', 'DeepSeek', { data_policy: { trains: false, retention: 'standard' } })] }] }, [nothing]);
        assert.strictEqual(kept.models[0].offers[0].company_says, undefined, '"Keeps nothing" is not said of an offer that keeps');
    }

    console.log('company-says: each offer says what its company does; not read says so; the list never stalls a page');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
