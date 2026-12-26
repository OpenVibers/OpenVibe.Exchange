'use strict';
// Free is claimed only when AI says it is free now, on a current copy, with measured answers (plan 376). A copy that
// is cold, warm from disk and old, stale or partial makes no claim, and its free state is "unknown", not "paused". An
// offer with no successful samples, no price, or a nominal $0 card makes no claim. The arena ranks a model free only
// by the exact offer it runs.
//   node test/free-now.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { freeNow, freePaused, offersFreeState, freeState, freeAvailable } = require('../server/free-now');
const { createAi } = require('../server/ai');
const { createCompare } = require('../server/compare');
const { home, modelsPage, modelPage } = require('../server/views/exchange');
const platform = require('../server/views/platform');
const { candidatesOf } = require('../server/http/arena');
const { publicChoices, choicesFromView } = require('../server/http/estimate');

const offer = (extra = {}) => ({ provider: 'deepseek', provider_name: 'DeepSeek', model: 'deepseek-chat', id: 'deepseek/deepseek-chat@v1', trust: 'first-party', access: 'AUTHORIZED_WHOLESALE', status: 'up',
    free: false, free_tier: true, price: { in: 0.28, out: 0.42, cached: null }, speed: { p50_ms: 400, p95_ms: 900 }, uptime: 0.99, uptime_24h: 0.98, requests_24h: 40, ...extra });
const model = (offers, extra = {}) => ({ slug: 'deepseek/deepseek-chat', canonical: 'deepseek/deepseek-chat', name: 'DeepSeek Chat', family: 'DeepSeek',
    kind: 'chat', type: 'chat', context: 131072, requests_7d: 10, requests_today: 1, offers, ...extra });
const catalogOf = (offers, extra = {}) => ({ generated_at: '2026-12-22T09:00:00Z', window_days: 7, models: [model(offers)], ...extra });
const usage = { today: { requests: 0 }, totals: { requests: 0 }, by_day: [], by_model: [], by_product: [] };
const config = { chat: { perDay: 50 } };
const live = () => catalogOf([offer({ free_now: true })], { free_available: true });
const pausedCopy = () => catalogOf([offer({ free_now: false, status: 'down' })], { free_available: false });

/** Every surface that could say free, for one catalog: none of them may. */
function noClaim(catalog, what) {
    const m = (catalog.models || [])[0];
    const pages = [
        ['home', home({ catalog, usage, viewer: null, config })],
        ['models list', modelsPage({ catalog })],
        ['platform models', platform.modelsPage({ catalog })],
    ];
    if (m) pages.push(['model page', modelPage({ model: m, viewer: null })]);
    for (const [page, html] of pages) {
        assert.ok(!html.includes('Free to try'), `${what}, ${page}: no Free to try`);
        assert.ok(!html.includes('Free paused'), `${what}, ${page}: unknown is not Free paused`);
        assert.ok(!html.includes('messages free every day'), `${what}, ${page}: no free messages stat`);
        assert.ok(!html.includes(PAUSED_NOTICE), `${what}, ${page}: Try it does not say free messages are paused`);
    }
    assert.ok(candidatesOf(catalog).every((c) => !c.free), `${what}: the arena ranks nothing as free`);
    assert.ok(!publicChoices(catalog).some((c) => c.rung === 'allowance'), `${what}: the estimate offers no allowance`);
    assert.strictEqual(freeState(catalog), 'unknown', `${what}: the free state is unknown`);
}

// Try it's notice on a model page (main's tryIt, #561), said only when the model's aggregate free state is paused.
const PAUSED_NOTICE = 'Free messages are paused right now';

const sections = [];
const section = (name, fn) => sections.push([name, fn]);

section('rule', () => {
    assert.strictEqual(freeNow(offer()), false, 'free_tier without free_now is not free now');
    assert.strictEqual(freeNow(offer({ free_now: true })), true, 'AI says free now, the offer is priced and answered');
    assert.strictEqual(freeNow(offer({ free_now: true, status: 'down' })), false, 'a down offer is never free now');
    assert.strictEqual(freePaused(offer()), false, 'a missing flag is unknown, not paused');
    assert.strictEqual(freePaused(offer({ free_now: false })), true);
    assert.strictEqual(freeAvailable({}), false, 'a catalog without free_available makes no free claim');
    assert.strictEqual(freeAvailable(live()), true);
    assert.strictEqual(freeState(live()), 'available');
    assert.strictEqual(freeState(pausedCopy()), 'paused', 'AI said false on a current copy: paused');
});

section('cold-warm-stale-partial', async () => {
    const fail = async () => { throw new Error('AI is down'); };
    const answer = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), headers: { get: () => 'application/json' } });
    const aiConfig = (extra = {}) => ({ ai: { url: 'http://ai.test', timeoutMs: 1000, audience: 'ai', scope: '', ...extra }, oauth: {}, networkInternalUrl: 'http://network.test' });
    const quiet = { warn() {} };

    // Cold: AI does not answer and nothing was kept. Unknown, not paused and not free.
    const cold = await createAi({ config: aiConfig(), fetchImpl: fail, log: quiet }).catalog();
    assert.strictEqual(cold.unavailable, true);
    assert.strictEqual(freeState(cold), 'unknown', 'cold: unknown');
    assert.ok(!home({ catalog: cold, usage, viewer: null, config }).includes('messages free every day'), 'cold: no free messages stat');

    // Warm: a restarted Exchange reads back a copy that said free now, kept ten minutes ago; AI does not answer.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exchange-free-now-'));
    try {
        const t0 = 1_800_000_000_000;
        for (const [name, kept] of [['free', live()], ['paused', pausedCopy()]]) {
            const cacheFile = path.join(dir, `${name}.json`);
            fs.writeFileSync(cacheFile, JSON.stringify({ catalog: { at: t0, value: kept } }));
            const warm = await createAi({ config: aiConfig({ cacheFile }), fetchImpl: fail, log: quiet, now: () => t0 + 10 * 60_000 }).catalog();
            assert.strictEqual(warm.stale, true, `warm ${name}: the old copy says stale`);
            assert.strictEqual(warm.models[0].slug, 'deepseek/deepseek-chat', `warm ${name}: the copy is still shown`);
            noClaim(warm, `warm ${name} copy`);
        }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }

    // Stale: this process read a free copy, then AI stopped answering for more than five minutes. The same for the
    // windowed catalogue, and for a copy that said paused: an old "paused" is unknown now, too.
    for (const [name, body] of [['free', live()], ['paused', pausedCopy()]]) {
        let clock = 1_800_000_000_000;
        let down = false;
        const fetchImpl = async () => { if (down) throw new Error('AI is down'); return answer(body); };
        const ai = createAi({ config: aiConfig(), fetchImpl, log: quiet, now: () => clock });
        const fresh = await ai.catalog();
        const freshWindow = await ai.catalog('30d');
        if (name === 'free') { assert.strictEqual(freeState(fresh), 'available'); assert.strictEqual(freeState(freshWindow), 'available'); }
        else assert.strictEqual(freeState(fresh), 'paused');
        clock += 6 * 60_000; down = true;
        const stale = await ai.catalog();
        assert.strictEqual(stale.stale, true);
        noClaim(stale, `stale ${name} copy`);
        // The window's failed read answers its last copy at once (the first read past five minutes).
        const staleWindow = await ai.catalog('30d');
        assert.strictEqual(staleWindow.stale, true);
        noClaim(staleWindow, `stale ${name} window`);
    }
    // The stale copy dropped the flags; what this process keeps is untouched for the next good answer.
    assert.strictEqual(live().models[0].offers[0].free_now, true);

    // Partial: a fresh answer whose free evidence is incomplete, read the way the pages read it.
    const partials = [
        ['free_available missing', catalogOf([offer({ free_now: true })])],
        ['status missing', catalogOf([offer({ free_now: true, status: undefined })], { free_available: true })],
        ['free_tier missing', catalogOf([offer({ free_now: true, free_tier: undefined })], { free_available: true })],
        ['free_now missing', catalogOf([offer()], { free_available: true })],
        ['models missing', { generated_at: '2026-12-22T09:00:00Z', free_available: true }],
    ];
    for (const [what, body] of partials) {
        const ai = createAi({ config: aiConfig(), fetchImpl: async () => answer(body), log: quiet });
        noClaim(await ai.catalog(), `${what} (read)`);
        noClaim(await ai.catalog('24h'), `${what} (window read)`);
        // An offer's own evidence is incomplete: no claim even before the read drops the flags.
        if (what !== 'free_available missing') noClaim(body, what);
    }
});

section('early-outage-and-restart', async () => {
    const answer = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), headers: { get: () => 'application/json' } });
    const aiConfig = (extra = {}) => ({ ai: { url: 'http://ai.test', timeoutMs: 1000, audience: 'ai', scope: '', keepMs: 3_600_000, ...extra }, oauth: {}, networkInternalUrl: 'http://network.test' });
    const quiet = { warn() {} };
    // A background refresh settles on the next turns of the event loop (a rejected fetch, no timer).
    const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
    const price = (c) => c.models[0].offers[0].price.in;

    // Early outage: a confirmed copy (price, status, free state), then the refresh after 30 s fails, well inside five
    // minutes. The prices stay; the free or paused claim is not shown as current until AI answers again.
    for (const [name, body] of [['free', live()], ['paused', pausedCopy()]]) {
        let clock = 1_800_000_000_000;
        let down = false;
        const fetchImpl = async () => { if (down) throw new Error('AI is down'); return answer(body); };
        const ai = createAi({ config: aiConfig(), fetchImpl, log: quiet, now: () => clock });
        assert.strictEqual(freeState(await ai.catalog()), name === 'free' ? 'available' : 'paused', `${name}: confirmed`);
        assert.strictEqual(freeState(await ai.catalog('24h')), name === 'free' ? 'available' : 'paused', `${name}: window confirmed`);
        clock += 40_000; down = true;
        await ai.catalog(); await ai.catalog('24h'); // past its freshness: answers at once, refreshes behind it, which fails
        await settle();
        for (const [what, read] of [['catalogue', () => ai.catalog()], ['window', () => ai.catalog('24h')]]) {
            const after = await read();
            assert.notStrictEqual(after.stale, true, `early ${name} ${what}: under five minutes, not stale`);
            assert.strictEqual(price(after), 0.28, `early ${name} ${what}: the last prices are still shown`);
            noClaim(after, `early outage, ${name} ${what}`);
        }
        // AI answers again: the claim is current once more.
        await settle();
        down = false;
        await ai.catalog(); await ai.catalog('24h');
        await settle();
        assert.strictEqual(freeState(await ai.catalog()), name === 'free' ? 'available' : 'paused', `${name}: confirmed again`);
        assert.strictEqual(freeState(await ai.catalog('24h')), name === 'free' ? 'available' : 'paused', `${name}: window confirmed again`);
    }

    // Restart: the kept copy is one minute old (and ten seconds old, inside the 30 s freshness), AI does not answer.
    // What this process kept is not AI's word now: prices shown, free unknown; and it asks AI on the first read.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exchange-free-restart-'));
    try {
        const t0 = 1_800_000_000_000;
        for (const [name, kept] of [['free', live()], ['paused', pausedCopy()]]) {
            for (const age of [60_000, 10_000]) {
                const cacheFile = path.join(dir, `${name}-${age}.json`);
                fs.writeFileSync(cacheFile, JSON.stringify({ catalog: { at: t0, value: kept } }));
                let up = false;
                let asked = 0;
                const fetchImpl = async () => { asked += 1; if (!up) throw new Error('AI is down'); return answer(kept); };
                const ai = createAi({ config: aiConfig({ cacheFile }), fetchImpl, log: quiet, now: () => t0 + age });
                const first = await ai.catalog();
                assert.strictEqual(price(first), 0.28, `restart ${name} ${age}: the kept prices are shown`);
                noClaim(first, `restart, ${name} copy ${age / 1000} s old`);
                await settle();
                assert.ok(asked >= 1, `restart ${name} ${age}: AI is asked on the first read`);
                noClaim(await ai.catalog(), `restart, ${name} copy ${age / 1000} s old, after the failed read`);
                await settle();
                up = true;
                await ai.catalog();
                await settle();
                assert.strictEqual(freeState(await ai.catalog()), name === 'free' ? 'available' : 'paused', `restart ${name} ${age}: confirmed once AI answers`);
            }
        }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

section('restart-keeps-company-lines', async () => {
    // A restart reads back the kept company list next to the kept catalogue (main #583). The catalogue is still
    // unconfirmed, so its free claim is gone, but each offer keeps the line about what its company does.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exchange-free-says-'));
    try {
        const t0 = 1_800_000_000_000;
        const says = 'DeepSeek runs the model on its own servers.';
        const cacheFile = path.join(dir, 'kept.json');
        fs.writeFileSync(cacheFile, JSON.stringify({ catalog: { at: t0, value: live() }, companies: { at: t0, value: { companies: [{ id: 'deepseek', company: 'DeepSeek', says }] } } }));
        const config = { ai: { url: 'http://ai.test', timeoutMs: 1000, audience: 'ai', scope: '', cacheFile }, oauth: {}, networkInternalUrl: 'http://network.test' };
        const ai = createAi({ config, fetchImpl: async () => { throw new Error('AI is down'); }, log: { warn() {} }, now: () => t0 + 60_000 });
        const first = await ai.catalog();
        noClaim(first, 'restart with the company list');
        assert.strictEqual(first.models[0].offers[0].company_says, says, 'the kept company line is on the offer');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

section('mixed-paused-and-unknown-offers', () => {
    // One offer AI paused (free_now false), one free-tier offer whose free state is not known now (no free_now, or
    // free_now without measured answers). The model is not "Free paused": its aggregate is unknown. Each offer keeps
    // its own evidence on the model page.
    const paused = offer({ free_now: false, status: 'exhausted', id: 'deepseek/deepseek-chat@paused' });
    const unknowns = [
        ['free_now missing', offer({ provider: 'deepinfra', provider_name: 'DeepInfra', id: 'deepseek/deepseek-chat@v2' })],
        ['free_now without answers', offer({ provider: 'deepinfra', provider_name: 'DeepInfra', id: 'deepseek/deepseek-chat@v2', free_now: true, uptime_24h: null })],
        ['free_tier missing', offer({ provider: 'deepinfra', provider_name: 'DeepInfra', id: 'deepseek/deepseek-chat@v2', free_tier: undefined, free_now: undefined })],
    ];
    for (const [what, unknown] of unknowns) {
        const catalog = catalogOf([paused, unknown], { free_available: true });
        const m = catalog.models[0];
        assert.strictEqual(offersFreeState(m.offers), 'unknown', `${what}: the aggregate is unknown`);
        for (const [page, html] of [['models list', modelsPage({ catalog })], ['platform models', platform.modelsPage({ catalog })], ['home', home({ catalog, usage, viewer: null, config })]]) {
            assert.ok(!html.includes('Free paused'), `${what}, ${page}: the model is not labelled Free paused`);
            assert.ok(!html.includes('Free to try'), `${what}, ${page}: nor Free to try`);
        }
        const page = modelPage({ model: m, viewer: { kind: 'user', subject: 'p1' } });
        const head = page.slice(0, page.indexOf('ex-offer-name'));
        assert.ok(!head.includes('Free paused'), `${what}, model page: the model's own badges do not say Free paused`);
        assert.strictEqual((page.match(/Free paused/g) || []).length, 1, `${what}, model page: the paused offer alone keeps its label`);
        assert.ok(!page.includes(PAUSED_NOTICE), `${what}, model page: Try it does not say free messages are paused`);
    }
    // Every free-tier offer paused (a paid offer beside it, not free-tier by AI's word): the model is paused.
    const paid = offer({ provider: 'deepinfra', provider_name: 'DeepInfra', id: 'deepseek/deepseek-chat@v2', free_tier: false, free_now: false });
    const catalog = catalogOf([paused, paid], { free_available: false });
    assert.strictEqual(offersFreeState(catalog.models[0].offers), 'paused');
    assert.ok(modelsPage({ catalog }).includes('Free paused'));
    assert.ok(platform.modelsPage({ catalog }).includes('Free paused'));
    assert.ok(modelPage({ model: catalog.models[0], viewer: null }).includes('Free paused'));
    assert.ok(modelPage({ model: catalog.models[0], viewer: null }).includes(PAUSED_NOTICE), 'Try it says free messages are paused');
    // Some offer free now: the model is free to try, whatever the others say.
    assert.strictEqual(offersFreeState([paused, offer({ free_now: true })]), 'available');
});

section('platform-counts-only-answering-offers', () => {
    // Main (#502): a /models row is built from the offers that answer now; a model whose every offer is down is
    // Unavailable. The free state on that row is the same offers' aggregate: a down offer neither pauses nor blurs it.
    const downPaused = catalogOf([offer({ free_now: false, status: 'down' })], { free_available: false });
    const row = platform.modelsPage({ catalog: downPaused });
    assert.ok(row.includes('Unavailable'), 'every offer down: the row says Unavailable');
    assert.ok(!row.includes('Free paused'), 'a down offer does not label the row Free paused');
    assert.ok(!row.includes('Free to try'));
    // An answering offer AI paused, beside a down offer whose free state is not known: the row is Free paused.
    const upPaused = offer({ free_now: false, status: 'degraded', id: 'deepseek/deepseek-chat@paused' });
    const downUnknown = offer({ provider: 'deepinfra', provider_name: 'DeepInfra', id: 'deepseek/deepseek-chat@v2', status: 'down' });
    const mixed = platform.modelsPage({ catalog: catalogOf([upPaused, downUnknown], { free_available: false }) });
    assert.ok(mixed.includes('Free paused'), 'the answering offers are all paused: the row says Free paused');
    assert.ok(!mixed.includes('Unavailable'));
    // A down offer AI still marks free now never makes the row Free to try.
    const downFree = platform.modelsPage({ catalog: catalogOf([offer({ free_now: true, status: 'down' })], { free_available: true }) });
    assert.ok(!downFree.includes('Free to try'));
    assert.ok(downFree.includes('Unavailable'));
});

section('success-required', async () => {
    // AI says free_now for any free-tier offer whose status is up, and up is what an unmeasured offer reads: no
    // successful answers is no claim, and neither is an offer without a rate card or with a nominal $0 one.
    const cases = [
        ['no samples in 24 h', offer({ free_now: true, uptime_24h: null, requests_24h: 3 })],
        ['samples, none succeeded', offer({ free_now: true, uptime_24h: 0, requests_24h: 40 })],
        ['unpriced (no rate card)', offer({ free_now: true, free: true, price: null })],
        ['nominal price', offer({ free_now: true, price: { in: null, out: null } })],
    ];
    for (const [what, o] of cases) {
        assert.strictEqual(freeNow(o), false, `${what}: not free now`);
        noClaim(catalogOf([o], { free_available: true }), what);
    }
    // Capacity with no rate card (free: true) and a nominal $0 card are not free now either, without free_now.
    const unpriced = offer({ free_tier: false, free: true, price: null, id: 'deepseek/deepseek-chat@box' });
    const zero = offer({ free_tier: false, price: { in: 0, out: 0, cached: null }, id: 'deepseek/deepseek-chat@zero' });
    for (const [what, o] of [['no rate card', unpriced], ['a $0 card', zero]]) {
        const catalog = catalogOf([o], { free_available: true });
        noClaim(catalog, what);
        const compare = createCompare({ ai: { catalog: async () => catalog }, bench: { board: async () => ({ rows: [] }) }, log: { warn() {} } });
        const listed = (await compare.methods.models()).models[0];
        assert.strictEqual(listed.free, false, `${what}: the comparison does not call the model free`);
        assert.strictEqual(listed.tiers.free_offers, 0, `${what}: no free offer is counted`);
    }
    // An AI choice marked free or free_tier is priced on credits, not put on the allowance at no cost.
    const catalog = catalogOf([offer({ free_now: true, uptime_24h: null })], { free_available: true });
    const choices = choicesFromView({ options: { openvibe: [
        { model: 'deepseek/deepseek-chat', source: 'openvibe', free_tier: true },
        { model: 'other/unpriced', source: 'openvibe', free: true },
    ] } }, catalog);
    assert.ok(!choices.some((c) => c.rung === 'allowance'), 'free and free_tier on a choice are not an allowance');
    assert.strictEqual(choices.find((c) => c.id === 'other/unpriced').available, false, 'an unpriced choice cannot be estimated, not free');

    // The affirmative case: AI's word, a live status, a price and successful answers in the last 24 hours.
    const good = catalogOf([offer({ free_now: true })], { free_available: true });
    assert.ok(modelPage({ model: good.models[0], viewer: null }).includes('Free to try'));
    assert.ok(modelsPage({ catalog: good }).includes('Free to try'));
    assert.ok(home({ catalog: good, usage, viewer: null, config }).includes('messages free every day'));
    const compare = createCompare({ ai: { catalog: async () => good }, bench: { board: async () => ({ rows: [] }) }, log: { warn() {} } });
    const listed = (await compare.methods.models()).models[0];
    assert.strictEqual(listed.free, true);
    assert.strictEqual(listed.tiers.free_offers, 1);
});

section('selected-offer (arena)', () => {
    // The free offer is one artifact; a different, cheaper artifact is paid. The arena runs the free one and ranks it
    // free; it never ranks the model free while running the paid artifact.
    const free = offer({ free_now: true, id: 'deepseek/deepseek-chat@free', price: { in: 0.28, out: 0.42 } });
    const paid = offer({ provider: 'deepinfra', provider_name: 'DeepInfra', id: 'deepseek/deepseek-chat@v2', free_tier: false, price: { in: 0.1, out: 0.1 } });
    const [c] = candidatesOf(catalogOf([paid, free], { free_available: true }));
    assert.strictEqual(c.free, true);
    assert.strictEqual(c.modelId, 'deepseek/deepseek-chat@free', 'the free artifact is the one run');
    assert.strictEqual(c.offer, c.model.offers[1]);
    // A free offer that names no artifact cannot be pinned: the run would go by the model's name, so it is not free.
    const [loose] = candidatesOf(catalogOf([paid, offer({ free_now: true, id: null })], { free_available: true }));
    assert.strictEqual(loose.free, false);
    assert.strictEqual(loose.modelId, 'deepseek/deepseek-chat@v2');
    // An unverified free-tier offer beside a paid one: the paid one runs, and it is not free.
    const [unverified] = candidatesOf(catalogOf([paid, offer({ id: 'deepseek/deepseek-chat@free' })], { free_available: true }));
    assert.strictEqual(unverified.free, false);
    // Plan 398: a free artifact OpenVibe may not sell never plays, and never ranks the model free.
    const [sold] = candidatesOf(catalogOf([paid, { ...free, access: 'UNVERIFIED' }], { free_available: true }));
    assert.strictEqual(sold.free, false, 'an unsold free artifact does not make the model free');
    assert.strictEqual(sold.modelId, 'deepseek/deepseek-chat@v2', 'the sold paid artifact plays, not the unsold free one');
});

(async () => {
    let failed = 0;
    for (const [name, fn] of sections) {
        try { await fn(); console.log(`free-now::${name}: passed`); } catch (err) { failed += 1; console.error(`free-now::${name} failed:`, err); }
    }
    process.exit(failed ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
