'use strict';
/**
 * From price to your first call (plan item 157): the public /pricing and /models pages, and their Markdown twins,
 * lead to the keys, the usage, the own endpoint and the GPU quote (dry run), and each step says its cap and who
 * approves it. The links land on routes that still answer: the signed-in pages send a stranger to sign in, and
 * /own shows the quote form while renting is off.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');

const STEPS = [
    ['/dashboard/keys#new', 'Make a key', 'Each key has a monthly cap you set', 'You make each key and can revoke it'],
    ['/dashboard/usage', 'See what you spent', 'It spends nothing', 'only after you say yes in Privacy'],
    ['/own', 'Rent a GPU of your own', 'Billing holds the worst case before a GPU is rented', 'Nothing starts until you press Start'],
    ['/own#quote', 'Price one first', 'A quote spends nothing', 'Renting is off by default'],
];

(async () => {
    // One registry row the live catalogue does not carry: available, routing on, a rate card below four decimals.
    const ai = createFakeAi();
    const listed = ai.directory.bind(ai);
    const routed = { id: 'parasail/fixture-0', provider: 'parasail', provider_name: 'Parasail', model: 'fixture-0', name: 'Parasail fixture 0',
        status: 'available', routing_enabled: true, price: { input_per_million: 0.00001, output_per_million: 0.00002 } };
    ai.directory = async () => { const d = await listed(); return { ...d, models: [...d.models, routed] }; };
    const t = await boot({ ai });
    try {
        await check('/models: a row that says Use lands on a call; a registry-only row says Details, with its real price', async () => {
            const r = await t.get('/models');
            assert.strictEqual(r.status, 200);
            const rows = [...r.text.matchAll(/<li class="xr-row[^"]*"><a href="([^"]+)">[\s\S]*?<span class="xr-use">([^<]+)<\/span><\/a><\/li>/g)];
            const mine = rows.find(([html]) => html.includes('Parasail fixture 0'));
            assert.ok(mine, 'the registry-only row is listed');
            assert.ok(mine[0].includes('In $0.00001 · Out $0.00002'), 'its positive prices are not shown as $0');
            for (const [, href, label] of rows) {
                const landed = await t.get(href);
                assert.strictEqual(landed.status, 200, href);
                if (label === 'Use') assert.ok(landed.text.includes('openvibe.chat/vibe?models='), `${href}: Use lands on a call action`);
            }
            assert.strictEqual(mine[2], 'Details', 'the row outside the live catalogue promises no call');
        });
        for (const path of ['/pricing', '/models']) {
            await check(`${path} links each step with its cap and its approval`, async () => {
                const r = await t.get(path);
                assert.strictEqual(r.status, 200);
                assert.ok(r.text.includes('From price to your first call'), 'the section is there');
                for (const [href, name, cap, yes] of STEPS) {
                    assert.ok(r.text.includes(`<a class="xpr-go" href="${href}">${name}</a>`), `${path} links ${name} to ${href}`);
                    assert.ok(r.text.includes(cap), `${path}: ${name}'s cap`);
                    assert.ok(r.text.includes(yes), `${path}: ${name}'s approval`);
                }
            });
            await check(`${path}.md carries the same steps`, async () => {
                const r = await t.get(`${path}.md`);
                assert.strictEqual(r.status, 200);
                for (const [href, name, cap, yes] of STEPS) {
                    assert.ok(r.text.includes(name) && r.text.includes(href.split('#')[0]), `${path}.md: ${name} and its link`);
                    assert.ok(r.text.includes(cap) && r.text.includes(yes), `${path}.md: ${name}'s cap and approval`);
                }
            });
        }

        await check('a service\'s daily limit is promised only when the person sets one (it can be "No daily limit")', async () => {
            const { DAY_CAPS } = require('../server/views/spending');
            assert.ok(DAY_CAPS.includes(0), 'the spending page offers no daily limit');
            for (const path of ['/pricing', '/models', '/pricing.md', '/models.md']) {
                const r = await t.get(path);
                assert.strictEqual(r.status, 200, path);
                assert.ok(!r.text.includes('with a cap a task and a day'), `${path} does not promise a daily cap every yes may lack`);
                assert.ok(r.text.includes('never more than your cap on one task, and your daily limit if you set one'), `${path} says the daily limit is the person's choice`);
            }
        });

        await check('each link lands: signed-in pages ask a stranger to sign in, /own shows the quote while renting is off', async () => {
            for (const p of ['/dashboard/keys', '/dashboard/usage']) {
                const r = await t.get(p);
                assert.strictEqual(r.status, 303, p);
                assert.strictEqual(r.headers.get('location'), `/auth/login?next=${encodeURIComponent(p)}`, p);
            }
            const own = await t.get('/own');
            assert.strictEqual(own.status, 200);
            assert.ok(own.text.includes('id="quote"'), 'the quote anchor is on /own');
            assert.ok(own.text.includes('A quote does not start a GPU or charge your Vibes'), 'the dry run says it spends nothing');
            assert.ok(!own.text.includes('Start my endpoint'), 'nothing to start while it is off');
        });
    } finally {
        await t.close();
    }
    done();
})();
