'use strict';
/**
 * A Markdown twin says what its page says (M6-1 review on #533), asked for every way an agent asks: by name (/x.md),
 * by query (?format=markdown) and by Accept: text/markdown, with GET and HEAD.
 *   1. /pricing.md is the pricing page: the tariff and the billing and idle terms, and /pricing names its twin.
 *   2. /models.md searches as /models does: the same words, filters and status, and a bad filter is a 400, not an
 *      empty 200.
 *   3. /sell and /ai moved to OpenVibe Link and OpenVibe.Report: their twins move there too, never the retired local
 *      page, and llms.txt names the owner.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');

const MD = { headers: { accept: 'text/markdown' } };
// The three ways an agent asks for a page's Markdown, for a path and an optional query string.
const ways = (path, query = '') => [
    ['named', `${path}.md${query ? `?${query}` : ''}`, {}],
    ['query', `${path}?${query ? `${query}&` : ''}format=markdown`, {}],
    ['accept', `${path}${query ? `?${query}` : ''}`, MD],
];

(async () => {
    const t = await boot({ ai: createFakeAi() });
    try {
        await check('pricing: the twin carries the tariff and its terms, and the page names its twin', async () => {
            const html = await t.get('/pricing');
            assert.strictEqual(html.status, 200);
            assert.ok(html.text.includes('<link rel="alternate" type="text/markdown" href="https://openvibe.exchange/pricing.md">'), 'the head names /pricing.md');
            assert.match(String(html.headers.get('link')), /<https:\/\/openvibe\.exchange\/pricing\.md>; rel="alternate"; type="text\/markdown"/);
            for (const [way, path, o] of ways('/pricing')) {
                const r = await t.get(path, o);
                assert.strictEqual(r.status, 200, `${way} ${path}`);
                assert.match(r.headers.get('content-type'), /^text\/markdown/, way);
                for (const term of ['Your own provider key', 'OpenVibe adds 0%, with no cap and no end date', 'Managed models', 'per million tokens shown on each model',
                    'Your own endpoint', 'it stops when idle', 'per 1,000 searches', 'you pay only for what you use']) {
                    assert.ok(r.text.includes(term), `${way}: "${term}" in the twin`);
                }
                const head = await t.get(path, { ...o, method: 'HEAD' });
                assert.strictEqual(head.status, 200, `HEAD ${way}`);
                assert.match(head.headers.get('content-type'), /^text\/markdown/);
                assert.strictEqual(head.text, '');
            }
        });

        await check('models: the twin finds what the page finds, with the same filters and status', async () => {
            const cases = [
                // Words the page reads as intent, not as a name: the old twin matched them against names and listed nothing.
                ['q=cheap%20coder', ['DeepSeek Chat', 'Qwen3 32B'], ['Llama 3 8B abliterated']],
                // A filter: only the offers at or under $0.50 out per million.
                ['max_price=0.5', ['DeepSeek Chat'], ['Qwen3 32B', 'Llama 3 8B abliterated']],
                // A status other than available: nothing to call now.
                ['status=retired', [], ['Qwen3 32B', 'Llama 3 8B abliterated']],
            ];
            for (const [query, present, absent] of cases) {
                const page = await t.get(`/models?${query}`);
                assert.strictEqual(page.status, 200, query);
                for (const name of present) assert.ok(page.text.includes(name), `the page for ${query} lists ${name}`);
                for (const name of absent) assert.ok(!page.text.includes(name), `the page for ${query} leaves out ${name}`);
                for (const [way, path, o] of ways('/models', query)) {
                    const r = await t.get(path, o);
                    assert.strictEqual(r.status, 200, `${way} ${path}`);
                    assert.match(r.headers.get('content-type'), /^text\/markdown/);
                    for (const name of present) assert.ok(r.text.includes(name), `${way} ${path} lists ${name}`);
                    for (const name of absent) assert.ok(!r.text.includes(name), `${way} ${path} leaves out ${name}`);
                }
            }
        });

        await check('models: an invalid filter is a 400 on the page and on every twin, GET and HEAD', async () => {
            for (const query of ['max_price=-1', 'capability=%3Cscript%3E', 'rating_kind=..']) {
                const page = await t.get(`/models?${query}`);
                assert.strictEqual(page.status, 400, `page ${query}`);
                for (const [way, path, o] of ways('/models', query)) {
                    const r = await t.get(path, o);
                    assert.strictEqual(r.status, 400, `${way} ${path}`);
                    assert.match(r.headers.get('content-type'), /^text\/markdown/, `${way} ${path}`);
                    assert.ok(r.text.startsWith('# Invalid search'), r.text.slice(0, 80));
                    assert.ok(!/public/.test(String(r.headers.get('cache-control'))), 'a refusal is not kept by a shared cache');
                    const head = await t.get(path, { ...o, method: 'HEAD' });
                    assert.strictEqual(head.status, 400, `HEAD ${way} ${path}`);
                    assert.strictEqual(head.text, '');
                }
            }
        });

        await check('sell and ai: the page and every twin go to the owner, GET and HEAD', async () => {
            const moved = [
                ['/sell', 'https://openvibe.link', 'https://openvibe.link/index.md'],
                ['/ai', 'https://openvibe.report/ai/exchange', 'https://openvibe.report/ai/exchange.md'],
            ];
            for (const [path, page, twin] of moved) {
                for (const method of ['GET', 'HEAD']) {
                    const html = await t.get(path, { method });
                    assert.strictEqual(html.status, 301, `${method} ${path}`);
                    assert.strictEqual(html.headers.get('location'), page, `${method} ${path}`);
                    for (const [way, url, o] of ways(path)) {
                        const r = await t.get(url, { ...o, method });
                        assert.strictEqual(r.status, 301, `${method} ${way} ${url}: ${r.text.slice(0, 120)}`);
                        assert.strictEqual(r.headers.get('location'), twin, `${method} ${way} ${url}`);
                        assert.ok(!/text\/markdown/.test(String(r.headers.get('content-type'))), `${method} ${way} ${url} draws no local twin`);
                    }
                }
            }
            const llms = await t.get('/llms.txt');
            assert.ok(llms.text.includes('(https://openvibe.report/ai/exchange)'), 'llms.txt names AI in OpenVibe at OpenVibe.Report');
            assert.ok(!/openvibe\.exchange\/(?:ai|sell)(?:\.md)?\)/.test(llms.text), 'and no moved page here');
        });
    } finally {
        await done(t);
    }
})().catch((e) => { console.error(e); process.exit(1); });
