'use strict';
/**
 * A model page's Try it is the Shared composer (plan 239), not a separate textarea: the same box as Chat and the
 * model search. It opens OpenVibe.Chat with the model and the words (Chat's ?models= and ?ask=, which fill a new chat
 * and never send it), takes words only, keeps no draft, loads the composer's script and style, and the page's CSP
 * lets the form go to Chat.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const views = require('../server/views/exchange');

(async () => {
    const ai = createFakeAi();
    const t = await boot({ ai });
    try {
        await check('Try it is the Shared composer, opening Chat with this model and the words', async () => {
            const r = await t.get('/m/deepseek/deepseek-chat');
            assert.strictEqual(r.status, 200, r.text);
            const form = /<form class="ovt-composer"[^>]*id="model-try"[^>]*>[\s\S]*?<\/form>/.exec(r.text);
            assert.ok(form, 'the Try it panel draws the Shared composer');
            const html = form[0];
            assert.match(html, /method="get"/);
            assert.match(html, /action="https:\/\/openvibe\.chat\/vibe"/);
            assert.match(html, /<input type="hidden" name="models" value="deepseek\/deepseek-chat">/, 'the model travels with it');
            assert.match(html, /<textarea id="ovt-text" name="ask"[^>]*maxlength="1200"/, 'Chat keeps 1,200 characters of a prefill');
            assert.match(html, /placeholder="Ask DeepSeek Chat anything"/);
            assert.match(html, /aria-label="Open in Chat"/);
            assert.match(html, /You send it there\./, 'it says nothing runs until Chat');
            for (const a of ['data-ovc-no-files', 'data-ovc-no-more', 'data-ovc-no-draft']) assert.ok(html.includes(a), a);
            assert.ok(!r.text.includes('id="try-text"'), 'no separate trial textarea');
            assert.ok(r.text.includes('ov-composer.') && r.text.includes('thread.css'), 'the composer\'s script and style load');
            assert.ok(r.text.includes('https://openvibe.chat/vibe?models=deepseek%2Fdeepseek-chat'), 'the plain link to Chat stays');
            const csp = r.headers.get('content-security-policy') || '';
            assert.match(csp, /form-action [^;]*https:\/\/openvibe\.chat/, 'the CSP lets the form go to Chat');
        });

        await check('free paused: the box says so instead of the plain note', async () => {
            const catalog = await createFakeAi().catalog();
            const model = catalog.models.find((m) => (m.offers || []).some((o) => o.free_tier));
            assert.ok(model, 'the fake catalog has a free-tier model');
            const paused = { ...model, offers: model.offers.map((o) => (o.free_tier ? { ...o, free_now: false } : o)) };
            const html = views.modelPage({ model: paused, viewer: { kind: 'anonymous' }, path: '/m/x' });
            assert.match(html, /data-ovt-note role="status">Free messages are paused right now/);
        });
    } finally { await t.close(); }
    done();
})().catch((err) => { process.stderr.write(String(err.stack || err)); process.exit(1); });
