'use strict';
/**
 * The agent layer: /.well-known/agent.json, the home's discovery <link> and Link header, and Markdown twins of the
 * new public pages rendered signed out. A chat has no twin and is a 404; the well-known prefix is not swallowed.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');

(async () => {
    const t = await boot({ ai: createFakeAi() });
    try {
        await check('manifest is JSON with only the endpoints Exchange really serves', async () => {
            const r = await t.get('/.well-known/agent.json');
            assert.strictEqual(r.status, 200);
            assert.match(r.headers.get('content-type'), /application\/json/);
            const m = r.json();
            assert.strictEqual(m.id, 'exchange');
            assert.strictEqual(m.home, 'https://openvibe.exchange');
            assert.strictEqual(m.api, 'https://api.openvibe.exchange/v1');
            assert.strictEqual(m.docs, 'https://openvibe.exchange/api');
            assert.deepStrictEqual(m.policy.auth, ['none', 'Network OIDC']);
            assert.strictEqual(m.openapi, undefined, 'the API document is AI’s, not this site’s');
        });

        await check('the home names its twin in the head and the Link header', async () => {
            const r = await t.get('/');
            assert.strictEqual(r.status, 200);
            assert.ok(r.text.includes('<link rel="alternate" type="text/markdown" href="https://openvibe.exchange/index.md">'));
            assert.ok(r.text.includes('<link rel="describedby" href="/llms.txt">'));
            assert.match(r.headers.get('link'), /https:\/\/openvibe\.exchange\/index\.md>; rel="alternate"; type="text\/markdown"/);
        });

        await check('/index.md is Markdown of the same home', async () => {
            const r = await t.get('/index.md');
            assert.strictEqual(r.status, 200);
            assert.match(r.headers.get('content-type'), /text\/markdown/);
            assert.ok(r.text.startsWith('---\ntitle:'));
            assert.ok(r.text.includes('Every AI model, one account.'));
            assert.ok(r.text.includes('DeepSeek Chat'));
        });

        await check('the model page\'s structured data names what the page shows (the browser check, 11-15)', async () => {
            const r = await t.get('/m/deepseek/deepseek-chat');
            assert.strictEqual(r.status, 200);
            const ld = [...r.text.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).flat();
            const page = ld.find((n) => n && n['@type'] === 'WebPage');
            assert.ok(page, 'a WebPage');
            const visible = r.text.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<title[\s\S]*?<\/title>/g, '').replace(/<[^>]+>/g, ' ');
            assert.ok(visible.includes(page.name), `"${page.name}" is on the page`);
        });

        await check('a model page has a twin; a chat and an unknown .md are 404', async () => {
            const r = await t.get('/m/deepseek/deepseek-chat.md');
            assert.strictEqual(r.status, 200);
            assert.ok(r.text.includes('# DeepSeek Chat'));
            assert.ok(r.text.includes('no training'));
            // /chat moved to OpenVibe.Chat for good. Its .md has nothing of a chat either way: 404, or on to Vibe's own page there
            // (openvibe-shared 4.370.1: a page that moved to a sister site moves its Markdown version too).
            const chat = await t.get('/chat.md');
            assert.ok(chat.status === 404 || (chat.status === 301 && chat.headers.get('location') === 'https://openvibe.chat/vibe.md'), `${chat.status} ${chat.headers.get('location')}`);
            assert.strictEqual((await t.get('/no-such-page.md')).status, 404);
            // Every page llms.txt names has a twin (11-28: /code.md, /compute.md, /decisions.md and /search/accuracy.md
            // answered 404 to agents following llms.txt): a full one, or what the page list says of it.
            const acc = await t.get('/search/accuracy.md');
            assert.strictEqual(acc.status, 200);
            assert.ok(acc.text.includes('How accurate is search?'), 'the accuracy page itself');
            for (const [path, title] of [['/code.md', 'GitHub trending repositories'], ['/compute.md', 'GPU & computer prices per hour'], ['/decisions.md', 'AI decisions API: yes/no answers']]) {
                const r = await t.get(path);
                assert.strictEqual(r.status, 200, path);
                assert.match(r.headers.get('content-type'), /^text\/markdown/);
                assert.ok(r.text.includes(`# ${title}`), `${path} names its page`);
            }
        });

        await check('the companions and privacy/keys twins answer Markdown with their headings', async () => {
            const companions = await t.get('/companions.md');
            assert.strictEqual(companions.status, 200);
            assert.match(companions.headers.get('content-type'), /^text\/markdown/);
            assert.ok(companions.text.includes('# Characters'), 'the gallery twin names the page heading');

            const keys = await t.get('/privacy/keys.md');
            assert.strictEqual(keys.status, 200);
            assert.match(keys.headers.get('content-type'), /^text\/markdown/);
            assert.ok(keys.text.includes('# Your keys and accounts'), 'the keys twin names the page heading');
            assert.ok(keys.text.includes('Sign in'), 'signed out, it says what the page says to a signed-out visitor');
            assert.ok(!/api key|session cookie value|secret/i.test(keys.text), 'and nothing of an account credential');

            // The owner-only console has no public page, so it has no twin and no llms.txt link.
            assert.strictEqual((await t.get('/console.md')).status, 404);
            const llms = await t.get('/llms.txt');
            assert.ok(llms.text.includes('[The gallery](https://openvibe.exchange/companions.md)'));
            assert.ok(llms.text.includes('[Your keys and accounts](https://openvibe.exchange/privacy/keys.md)'));
            assert.ok(!llms.text.includes('/console'));
        });

        await check('/.well-known/security.txt is not swallowed by the layer', async () => {
            const r = await t.get('/.well-known/security.txt');
            assert.notStrictEqual(r.status, 200, 'the layer only takes agent.json');
        });
    } finally {
        await t.close();
        done();
    }
})();
