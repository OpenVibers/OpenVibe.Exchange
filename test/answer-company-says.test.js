'use strict';
// An answer's receipt says what the answering company does with what you send where it said "Anonymized": the run's
// provider and model find their catalog offer, and that offer's company line (OpenVibe.AI GET /api/v1/ai-companies)
// is read beside the answer (server/ai.js answerSays) and kept with it as `company_says`. No catalog or list yet, a key
// the catalog does not show (a person's own key, the pooled key), a line that promises more than the run declared, or
// an answer saved before this: the receipt says it was not read, never "Anonymized" and never another company's line.
//   node test/answer-company-says.test.js
const assert = require('node:assert/strict');
const { createAi, answerSays } = require('../server/ai');
const views = require('../server/views/exchange');

const ANTHROPIC = 'Keeps what you send for 30 days, and does not train on it.';
const DEEPSEEK = 'Keeps what you send, and trains on it. It keeps it in China.';
const UNREAD = 'What it does with what you send: not read yet';
const offer = (provider, provider_name, model, extra = {}) => ({
    provider, provider_name, model, kind: 'chat', trust: 'first-party', status: 'up', price: { in: 1, out: 2, cached: null }, speed: { p50_ms: 400, p95_ms: 900, ttft_ms: null }, uptime: 0.99, error_rate: 0.01,
    privacy: { label: 'anonymized' }, data_policy: { trains: false, retention_days: 30, region: 'us' }, ...extra,
});
const catalogBody = { count: 1, families: [], models: [{
    slug: 'org/model', name: 'Model', family: 'Claude', canonical: 'org/model',
    offers: [offer('anthropic', 'Anthropic', 'claude-x'), offer('deepseek', 'DeepSeek', 'deepseek-chat', { data_policy: { trains: true, region: 'china' } })],
}] };
const companies = { companies: [
    { id: 'anthropic', company: 'Anthropic', says: ANTHROPIC, keeps: { answer: 'yes', days: 30 }, trains: { answer: 'no' }, region: 'us' },
    { id: 'deepseek', company: 'DeepSeek', says: DEEPSEEK, keeps: { answer: 'yes', days: null }, trains: { answer: 'yes' }, region: 'china' },
] };
const config = {
    networkInternalUrl: 'http://network.test',
    oauth: { clientId: 'exchange', clientSecret: 'test-client-secret' },
    ai: { url: 'http://ai.test', audience: 'openvibe.ai', scope: 'ai.run.create', waitMs: 5000, timeoutMs: 10000 },
};
const json = (status, value) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const anon = { label: 'anonymized', retention: 'standard', training: false, region: 'us', trust: 'first-party', known: true };

function aiWith(runOf) {
    return createAi({ config, log: { warn() {} }, fetchImpl: async (url) => {
        const u = String(url);
        if (u.endsWith('/oauth/token')) return json(200, { access_token: 't', token_type: 'Bearer', expires_in: 300 });
        if (u.endsWith('/api/v1/ai-companies')) return json(200, companies);
        if (u.includes('/api/v1/exchange/catalog')) return json(200, catalogBody);
        if (u.includes('/api/v1/runs?wait=')) return json(200, { run: runOf() });
        if (u.includes('/api/v1/receipts/')) return json(404, {});
        throw new Error(`unexpected ${u}`);
    } });
}
const runOf = (provider, model, privacy = anon) => ({
    id: 'run_T', status: 'succeeded', output: { model, choices: [{ message: { content: 'Hello' } }] },
    provenance: { provider, model }, usage: { tokens_in: 10, tokens_out: 2, cost_usd: 0.001 }, explain: { privacy },
});
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const ask = (ai) => ai.chat({ model: 'org/model', messages: [{ role: 'user', content: 'Hi' }], subject: 'usr_T' });

(async () => {
    let run = runOf('anthropic', 'claude-x');
    const ai = aiWith(() => run);

    // Before any catalog or list is read: the answer keeps no sentence, and its receipt says it was not read.
    let out = await ask(ai);
    assert.equal(out.company_says, null, 'nothing read yet is no sentence');
    let why = views.whyPage({ result: out, catalog: { models: [] } });
    assert.ok(why.includes(UNREAD) && !/anonymized/i.test(why), 'the /why receipt says not read, not "anonymized"');

    // With the catalog and the list read, the answer carries its company's sentence, on every receipt that shows it.
    await ai.catalog(); await settle(); await ai.catalog();
    out = await ask(ai);
    assert.equal(out.company_says, ANTHROPIC, 'the answering offer\'s company line');
    why = views.whyPage({ result: out, catalog: { models: [] } });
    assert.ok(why.includes(`<dt>Privacy</dt><dd><span>${ANTHROPIC}</span></dd>`), 'the /why receipt says Anthropic\'s sentence');
    assert.ok(!/anonymized/i.test(why), 'and no "Anonymized"');
    const pv = views.answerPrivacy(out);
    assert.deepEqual([pv.label, pv.facts], [ANTHROPIC, ''], 'the label the Try it receipt (resultCard) prints is the sentence');
    const stored = { privacy: out.privacy, privacy_detail: out.privacy_detail, company_says: out.company_says };
    assert.equal(views.answerPrivacyHtml(stored), `<span>${ANTHROPIC}</span>`, 'a chat answer\'s saved receipt says it');

    // Another company's offer answers: its own sentence, never Anthropic's.
    run = runOf('deepseek', 'deepseek-chat', { ...anon, training: true, region: 'china' });
    assert.equal((await ask(ai)).company_says, DEEPSEEK);

    // A key the catalog does not show as an offer: a person's own key, the pooled key, a community machine.
    for (const provider of ['byo:usr_T:openai', 'shared', 'community:m1']) {
        run = runOf(provider, 'claude-x');
        assert.equal((await ask(ai)).company_says, null, `${provider} borrows no company's line`);
    }

    // The run declared less than the line says (it may train, keeps it elsewhere, or declared no policy): not used.
    for (const [privacy, why2] of [
        [{ ...anon, training: true }, 'the run may train'],
        [{ ...anon, region: 'eu' }, 'the run keeps it in another place'],
        [{ label: 'anonymized', retention: null, training: null, region: null, trust: null, known: false }, 'the run declared no policy'],
    ]) {
        run = runOf('anthropic', 'claude-x', privacy);
        out = await ask(ai);
        assert.equal(out.company_says, null, `no "does not train" when ${why2}`);
        assert.equal(views.answerPrivacyHtml(out), `<small class="ex-muted">${UNREAD}</small>`);
    }

    // A Private or Community answer keeps its label; no company line is looked up for it.
    run = runOf('anthropic', 'claude-x', { label: 'private', retention: 'none', training: false, region: null, trust: 'first-party', known: true });
    out = await ask(ai);
    assert.equal(out.company_says, null);
    assert.match(views.answerPrivacyHtml(out), /ovk-badge[^>]*>Private</);

    // Two offers of one key whose policies differ, and the run names neither model: the stricter reading, no sentence.
    const split = { models: [{ offers: [offer('anthropic', 'Anthropic', 'a'), offer('anthropic', 'Anthropic', 'b', { data_policy: { trains: true } })] }] };
    assert.equal(answerSays(split, companies.companies, { provider: 'anthropic', model: 'other', detail: anon }), null);
    assert.equal(answerSays(split, companies.companies, { provider: 'anthropic', model: 'a', detail: anon }), ANTHROPIC, 'the model that answered decides');

    // An answer saved before this change has no sentence: it says not read, never "Anonymized".
    const old = views.answerPrivacyHtml({ privacy: 'anonymized', privacy_detail: anon });
    assert.equal(old, `<small class="ex-muted">${UNREAD}</small>`);
    assert.equal(views.answerPrivacy({ privacy: 'anonymized', company_says: '   ' }).label, UNREAD, 'an empty sentence is none');

    console.log('answer-company-says: a receipt says its company\'s sentence; not read, another key or a weaker run says so');
})().catch((e) => { console.error(e); process.exitCode = 1; });
