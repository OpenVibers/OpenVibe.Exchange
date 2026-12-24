'use strict';
/**
 * "The company's rules" on a model page and in its Markdown twin, read from `rules` on the model AI sends (OpenVibe.AI
 * server/company-rules.js, in the catalog and /api/v1/exchange/models/{slug}): who may use it, what it may not be used
 * for, with whose key it runs here, each line with its page and the day it was read, and each offer's data policy
 * beside it. An older AI with no `rules`, a line nobody read, and a line without its https page or a real day say
 * "Not checked yet", never a guess.
 *   node test/model-company-rules.test.js
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const { modelPage } = require('../server/views/exchange');

const AGE = { says: 'Under 18 only with a legal guardian\'s consent.', source: 'https://cdn.deepseek.com/policies/en-US/deepseek-terms-of-use.html', read_on: '2026-12-24' };
const BUSINESS = { says: 'For developers, alone or for a company.', source: 'https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html', read_on: '2026-12-24' };
const BAN = { says: 'No sexual chatbots.', source: 'https://cdn.deepseek.com/policies/en-US/deepseek-terms-of-use.html', read_on: '2026-12-24' };
const NC = { says: 'Not checked yet', source: null, read_on: null };
const RULES = {
    company: 'DeepSeek', age: AGE, places: NC, business: BUSINESS, may_not: [BAN],
    key: { answer: 'ours', says: 'It runs here on OpenVibe\'s own key: you need no key of your own.' },
};
const block = (html) => {
    const at = html.indexOf('id="rules"');
    assert.ok(at > 0, 'the page has the block');
    const start = html.lastIndexOf('<section', at);
    return html.slice(start, html.indexOf('</section>', at) + '</section>'.length);
};
const notChecked = (html) => (html.match(/Not checked yet/g) || []).length;

(async () => {
    const ai = createFakeAi();
    // DeepSeek's model carries rules (this AI); Qwen's does not (an older AI release, or a model AI sent before rules).
    ai.catalogData.models[0].rules = RULES;
    const t = await boot({ ai });
    try {
        await check('the model page shows the company\'s rules, each line with its page and day', async () => {
            const r = await t.get('/m/deepseek/deepseek-chat');
            assert.strictEqual(r.status, 200);
            const b = block(r.text);
            assert.ok(b.includes('The company’s rules'), 'the heading');
            assert.ok(b.includes('<dd>DeepSeek</dd>'), 'the company');
            assert.ok(b.includes('Under 18 only with a legal guardian&#39;s consent.'), 'the age line');
            assert.ok(b.includes(`<a href="${AGE.source}" rel="noopener nofollow">cdn.deepseek.com</a>, read 2026-12-24`), 'its own page and day');
            assert.ok(b.includes(`href="${BUSINESS.source}"`), 'business or private, with its page');
            assert.ok(b.includes('No sexual chatbots.'), 'what it may not be used for');
            assert.ok(b.includes('It runs here on OpenVibe&#39;s own key'), 'whose key');
            assert.strictEqual(notChecked(b), 1, 'only places, which nobody read, is "Not checked yet"');
            // Each offer's data policy beside the rules: DeepSeek's says no training and no retention; DeepInfra's says none.
            assert.match(b, /<li><b>DeepSeek<\/b>:[^<]*<span[^>]*>[^<]*<\/span>[\s\S]*?no training · no retention · cn<\/small><\/li>/);
            assert.match(b, /<li><b>DeepInfra<\/b>:[\s\S]*?not stated[\s\S]*?<\/li>/);
        });

        await check('its Markdown twin says the same lines with their links', async () => {
            const r = await t.get('/m/deepseek/deepseek-chat.md');
            assert.strictEqual(r.status, 200);
            assert.match(r.headers.get('content-type'), /text\/markdown/);
            assert.ok(r.text.includes('The company’s rules'), 'the heading');
            assert.ok(r.text.includes('No sexual chatbots.'));
            assert.ok(r.text.includes(`](${AGE.source})`), 'the page is a Markdown link');
            assert.ok(r.text.includes('read 2026-12-24'));
            assert.ok(r.text.includes('Not checked yet'));
        });

        await check('an AI with no rules: every line says "Not checked yet", page and twin, the data policy still beside', async () => {
            for (const path of ['/m/qwen/qwen3-32b', '/m/qwen/qwen3-32b.md']) {
                const r = await t.get(path);
                assert.strictEqual(r.status, 200, path);
                const text = path.endsWith('.md') ? r.text : block(r.text);
                assert.ok(text.includes('The company’s rules'), `${path}: the block is there`);
                assert.strictEqual(notChecked(text), 6, `${path}: company, age, places, business, use and key`);
                assert.ok(!text.includes('read 20'), `${path}: no day is made up`);
                assert.ok(text.includes('Novita') && text.includes('no training · kept 30 d · sg'), `${path}: the offer's own policy`);
            }
        });
    } finally {
        await t.close();
    }

    await check('a line without its https page or a real day is not shown as a rule', async () => {
        const model = JSON.parse(JSON.stringify(ai.catalogData.models[0]));
        model.rules = {
            company: 'DeepSeek',
            age: { ...AGE, source: 'http://cdn.deepseek.com/terms' },
            places: { ...AGE, says: 'Anywhere.', source: 'javascript:alert(1)' },
            business: { ...BUSINESS, read_on: '2026-02-30' },
            may_not: [{ ...BAN, read_on: null }, { ...BAN, source: '' }, 'No racing.'],
            key: { answer: 'someone', says: 'Borrowed.' },
        };
        const b = block(modelPage({ model, viewer: null }));
        assert.strictEqual(notChecked(b), 5, 'age, places, business, use and key');
        assert.ok(!/javascript:|http:\/\/|Anywhere\.|Borrowed\.|No sexual chatbots|No racing/.test(b), 'nothing of a bad line shows');
        assert.ok(b.includes('<dd>DeepSeek</dd>'));
    });

    await check('a line read on a day still to come is not shown as a rule', async () => {
        const model = JSON.parse(JSON.stringify(ai.catalogData.models[0]));
        const today = new Date().toISOString().slice(0, 10);
        const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
        model.rules = { ...RULES, age: { ...AGE, read_on: tomorrow }, business: { ...BUSINESS, read_on: '2099-01-01' }, may_not: [{ ...BAN, read_on: today }] };
        const b = block(modelPage({ model, viewer: null }));
        assert.strictEqual(notChecked(b), 3, 'age and business, read on days to come, and places, which nobody read');
        assert.ok(!b.includes(`read ${tomorrow}`) && !b.includes('read 2099-01-01') && !b.includes('legal guardian'), 'no day to come is said');
        assert.ok(b.includes(`No sexual chatbots. <small class="ex-rule-src"><a href="${BAN.source}" rel="noopener nofollow">cdn.deepseek.com</a>, read ${today}</small>`), 'a line read today still shows');
    });
    done();
})();
