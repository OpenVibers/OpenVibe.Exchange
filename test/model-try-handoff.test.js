'use strict';
/**
 * A model page's Try it hands over to OpenVibe.Chat without losing or leaking what the person writes (PR #561 review):
 *  1. No person's words leave in an address. Chat takes another site's words only as ?ask=, and its access log keeps
 *     the request line whether or not they send, so no form on the page carries text to another site by GET, the
 *     links to Chat carry only the model, and the CSP lets no form go to Chat.
 *  2. No send from here can go out with the wrong model. Only Chat's script reads ?models=, so nothing on the page
 *     submits to Chat; Try it is a link carrying the model, and Chat's own box is where the person writes and sends.
 *  3. No words are cut silently. Nothing on the page caps a box at Chat's 1,200-character prefill, which dictation
 *     writes past, because there is no box: the page loads no composer.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const views = require('../server/views/exchange');

const forms = (html) => html.match(/<form\b[^>]*>[\s\S]*?<\/form>/g) || [];
const attr = (tag, name) => { const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag); return m ? m[1] : null; };
const tryPanel = (html) => { const at = html.indexOf('id="try"'); assert.ok(at > 0, 'the page has a Try it panel'); const end = html.indexOf('id="code"', at); return html.slice(at, end > 0 ? end : undefined); };

(async () => {
    const ai = createFakeAi();
    const t = await boot({ ai });
    try {
        const r = await t.get('/m/deepseek/deepseek-chat');
        assert.strictEqual(r.status, 200, r.text);

        await check('1. no person\'s words leave in an address: no GET form to another site, links carry only the model', async () => {
            for (const f of forms(r.text)) {
                const open = /<form\b[^>]*>/.exec(f)[0];
                const action = attr(open, 'action') || '';
                const method = (attr(open, 'method') || 'get').toLowerCase();
                const offSite = /^https?:\/\//i.test(action) && !action.startsWith(t.config.baseUrl);
                assert.ok(!(offSite && method === 'get' && /<(textarea|input)\b(?![^>]*type="(hidden|submit|checkbox|radio)")/i.test(f)),
                    `a form sends what is typed in it to ${action} in the address`);
            }
            assert.ok(!/\bname="ask"/.test(r.text), 'no field named ask');
            for (const href of r.text.match(/https:\/\/openvibe\.chat\/vibe[^"'\s<]*/g) || []) {
                const q = new URL(href.replace(/&amp;/g, '&')).searchParams;
                assert.deepStrictEqual([...q.keys()].filter((k) => k !== 'models'), [], `${href} carries only the model`);
            }
            const csp = r.headers.get('content-security-policy') || '';
            const formAction = (/form-action ([^;]*)/.exec(csp) || [])[1] || '';
            assert.ok(formAction && !formAction.includes('openvibe.chat'), 'the CSP lets no form go to Chat');
        });

        await check('1. an old Try it POST is not turned into an address with the words', async () => {
            const res = await t.get('/m/deepseek/deepseek-chat/try', { form: { text: 'my private words', ask: 'my private words' } });
            assert.strictEqual(res.status, 301);
            const to = res.headers.get('location') || '';
            assert.strictEqual(to, 'https://openvibe.chat/vibe?models=deepseek%2Fdeepseek-chat');
        });

        await check('2. nothing on the page submits to Chat; Try it is the link carrying this model', async () => {
            for (const f of forms(r.text)) assert.ok(!/action="https:\/\/openvibe\.chat/.test(f), 'no form submits to Chat, where only a script reads the model');
            const panel = tryPanel(r.text);
            assert.ok(!/<form\b/.test(panel), 'Try it has no form');
            const link = /<a\b[^>]*href="https:\/\/openvibe\.chat\/vibe\?models=deepseek%2Fdeepseek-chat"[^>]*>[\s\S]*?<\/a>/.exec(panel);
            assert.ok(link, 'Try it links to Chat with this model');
            assert.match(link[0], /Chat with DeepSeek Chat/);
            assert.ok(!/ovk-btn--quiet/.test(/<a\b[^>]*>/.exec(link[0])[0]), 'the link is Try it\'s main action');
        });

        await check('3. no box whose words a cap can cut: the page draws and loads no composer', async () => {
            const panel = tryPanel(r.text);
            assert.ok(!/<textarea\b/.test(panel), 'Try it has no box');
            assert.ok(!/maxlength="1200"/.test(r.text), 'nothing is capped at Chat\'s prefill');
            assert.ok(!r.text.includes('ov-composer.'), 'the composer\'s script (dictation) is not loaded on a model page');
            assert.ok(!r.text.includes('id="try-text"'), 'and the old trial box is gone');
        });

        await check('free paused: Try it says so', async () => {
            const catalog = await createFakeAi().catalog();
            const model = catalog.models.find((m) => (m.offers || []).some((o) => o.free_tier));
            assert.ok(model, 'the fake catalog has a free-tier model');
            const paused = { ...model, offers: model.offers.map((o) => (o.free_tier ? { ...o, free_now: false } : o)) };
            const html = views.modelPage({ model: paused, viewer: { kind: 'anonymous' }, path: '/m/x' });
            assert.match(tryPanel(html), /Free messages are paused right now/);
            const live = views.modelPage({ model, viewer: { kind: 'anonymous' }, path: '/m/x' });
            assert.doesNotMatch(tryPanel(live), /Free messages are paused right now/);
        });
    } finally { await t.close(); }
    done();
})().catch((err) => { process.stderr.write(String(err.stack || err)); process.exit(1); });
