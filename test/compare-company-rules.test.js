'use strict';
/**
 * "The company's rules" in the Compare model API and on OpenVibe.Compare's model page: the same lines as Exchange's
 * model page, from `rules` on the model in AI's catalog, each with its page and the day it was read. An AI with no
 * `rules` (an older release), a line nobody read, and a line dated after today on the server's clock say
 * "Not checked yet", never a guess.
 *   node test/compare-company-rules.test.js
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const { createFakeBench } = require('./helpers/bench');

const HOST = { 'x-forwarded-host': 'openvibe.compare' };
const AGE = { says: 'Under 18 only with a legal guardian\'s consent.', source: 'https://cdn.deepseek.com/policies/en-US/deepseek-terms-of-use.html', read_on: '2026-12-24' };
const BUSINESS = { says: 'For developers, alone or for a company.', source: 'https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html', read_on: '2026-12-20' };
const BAN = { says: 'No sexual chatbots.', source: 'https://cdn.deepseek.com/policies/en-US/deepseek-terms-of-use.html', read_on: '2026-12-20' };
const RULES = {
    company: 'DeepSeek', age: AGE, places: { says: 'Not checked yet', source: null, read_on: null }, business: BUSINESS,
    may_not: [BAN, { says: 'Anything.', source: 'javascript:alert(1)', read_on: '2026-12-20' }],
    key: { answer: 'ours', says: 'It runs here on OpenVibe\'s own key: you need no key of your own.' },
};
const NC = { checked: false, says: 'Not checked yet', source: null, read_on: null };
const block = (html) => {
    const at = html.indexOf('id="rules"');
    assert.ok(at > 0, 'the page has the block');
    return html.slice(html.lastIndexOf('<section', at), html.indexOf('</section>', at) + '</section>'.length);
};
// The rows both sites share: everything before each offer's own data policy, which each site words its own way.
const sharedRows = (html) => { const b = block(html); return b.slice(b.indexOf('<dl class="ex-rules">'), b.indexOf('<dt>What is kept')); };
const notChecked = (s) => (s.match(/Not checked yet/g) || []).length;

const start = async (now) => {
    const ai = createFakeAi();
    // DeepSeek's model carries rules (this AI); Qwen's does not (an AI release from before rules).
    ai.catalogData.models[0].rules = JSON.parse(JSON.stringify(RULES));
    return boot({ ai, bench: createFakeBench({ boards: {} }), now });
};

(async () => {
    const t = await start(() => Date.parse('2026-12-31T12:00:00Z'));
    try {
        await check('the Compare model API carries the company\'s rules, each line with its page and day', async () => {
            const r = await t.get('/api/v1/compare/ai/models/deepseek/deepseek-chat');
            assert.strictEqual(r.status, 200, r.text);
            const { rules, method, sources } = r.json();
            assert.strictEqual(rules.checked, true);
            assert.deepStrictEqual(rules.company, { checked: true, says: 'DeepSeek' });
            assert.deepStrictEqual(rules.age, { checked: true, ...AGE });
            assert.deepStrictEqual(rules.places, NC, 'a line nobody read');
            assert.deepStrictEqual(rules.business, { checked: true, ...BUSINESS });
            assert.deepStrictEqual(rules.may_not, { checked: true, says: null, lines: [{ checked: true, ...BAN }] }, 'a line without an https page is dropped');
            assert.deepStrictEqual(rules.key, { checked: true, answer: 'ours', says: RULES.key.says });
            assert.ok(method.rules && method.rules.includes('Not checked yet'), 'the method says how a line is read');
            assert.ok(sources[0].fields.includes('company rules'), 'the source names the field');
        });

        await check('a model AI sent without rules says "Not checked yet" in every field of the API', async () => {
            const { rules } = (await t.get('/api/v1/compare/ai/models/qwen/qwen3-32b')).json();
            assert.deepStrictEqual(rules, {
                checked: false, company: { checked: false, says: 'Not checked yet' }, age: NC, places: NC, business: NC,
                may_not: { checked: false, says: 'Not checked yet', lines: [] }, key: { checked: false, answer: null, says: 'Not checked yet' },
            });
        });

        await check('OpenVibe.Compare\'s model page shows the same lines as Exchange\'s model page', async () => {
            const r = await t.get('/models/deepseek/deepseek-chat', { headers: HOST });
            assert.strictEqual(r.status, 200, r.text);
            const b = block(r.text);
            assert.ok(b.includes('The company’s rules'), 'the heading');
            assert.ok(b.includes('<dd>DeepSeek</dd>'), 'the company');
            assert.ok(b.includes(`<a href="${AGE.source}" rel="noopener nofollow">cdn.deepseek.com</a>, read 2026-12-24`), 'its own page and day');
            assert.ok(b.includes('No sexual chatbots.') && !b.includes('javascript:') && !b.includes('Anything.'), 'only lines with a page');
            assert.ok(b.includes('It runs here on OpenVibe&#39;s own key'), 'whose key');
            assert.strictEqual(notChecked(b), 1, 'only places, which nobody read');
            assert.match(b, /<dt>What is kept or trained on<\/dt><dd><ul class="ex-rules-list"><li><b>DeepSeek<\/b>: no training · no retention<\/li>/, 'each offer\'s own data policy beside');
            const exchange = await t.get('/m/deepseek/deepseek-chat');
            assert.strictEqual(exchange.status, 200);
            assert.strictEqual(sharedRows(r.text), sharedRows(exchange.text), 'one reading, the same rows on both sites');
        });

        await check('a model without rules: the Compare page says "Not checked yet", and the data policy still shows', async () => {
            const r = await t.get('/models/qwen/qwen3-32b', { headers: HOST });
            assert.strictEqual(r.status, 200, r.text);
            const b = block(r.text);
            assert.strictEqual(notChecked(b), 6, 'company, age, places, business, use and key');
            assert.ok(!b.includes('read 20'), 'no day is made up');
            assert.ok(b.includes('<b>Novita</b>: no training · kept 30 d'), 'the offer\'s own policy');
        });
    } finally {
        await t.close();
    }

    // The server's clock, not the reader's: on 2026-12-22 a line read on 12-24 has not been read yet.
    const early = await start(() => Date.parse('2026-12-22T12:00:00Z'));
    try {
        await check('a line dated after today on the server\'s clock is "Not checked yet", page and API', async () => {
            const { rules } = (await early.get('/api/v1/compare/ai/models/deepseek/deepseek-chat')).json();
            assert.deepStrictEqual(rules.age, NC, 'read on 12-24, two days from now');
            assert.deepStrictEqual(rules.business, { checked: true, ...BUSINESS }, 'read on 12-20');
            const b = block((await early.get('/models/deepseek/deepseek-chat', { headers: HOST })).text);
            assert.ok(!b.includes('legal guardian') && !b.includes('read 2026-12-24'), 'no day to come is said');
            assert.strictEqual(notChecked(b), 2, 'age and places');
        });
    } finally {
        await early.close();
    }
    done();
})();
