'use strict';
// Plan 239: the owner console's Models page asks AI for one provider's page (?per_page=60 with the provider, page and
// search) and draws its provider chips and page links from AI's `providers`, `page` and `pages`, never the whole
// catalogue (config-agent 12-05: the full Models read timed out). An AI without per_page still answers the whole list,
// which the view pages itself (test/console-ai.test.js).
const assert = require('assert');
const express = require('express');
const { createServer } = require('http');
const { createConsoleRoutes } = require('../server/http/console');
const { modelsSection } = require('../server/views/console-ai');

const row = (provider, i, extra = {}) => ({ provider, model: `${provider}-m${i}`, display_name: `${provider} model ${i}`,
    accepted_price: { in_per_mtok: 1, out_per_mtok: 2 }, route: { live: true, reasons: [], key_present: true, pending_prices: 0 }, ...extra });
const chipsOf = (html, label) => ((html.split(`aria-label="${label}"`)[1] || '').split('</nav>')[0].match(/<a class="exc-chip/g) || []).length;
const rows = (html) => (html.match(/<li class="exc-model">/g) || []).length;

const calls = [];
let answer = {};
const app = express();
app.use((req, _res, next) => { req.viewer = { kind: 'user', subject: 'usr_01JAB2C3D4E5F6G7H8J9K0MNPX', role: 'owner', displayName: 'Owner' }; next(); });
app.use(createConsoleRoutes({ config: { baseUrl: 'https://openvibe.exchange' }, ai: { async adminRequest(path) { calls.push(path); return answer; } } }));

(async () => {
    const server = createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const get = async (path) => { calls.length = 0; const res = await fetch(`${base}${path}`); const html = await res.text(); assert.strictEqual(res.status, 200, html); return html; };
    try {
        // What the page asks AI for: a page of 60, only the provider, page and search, each one short string.
        await get('/console/models');
        assert.deepStrictEqual(calls, ['/api/v1/admin/console/models?per_page=60'], 'the first page of the provider AI picks');
        await get('/console/models?provider=alpha&page=3&q=%20needle%20&per_page=5000&extra=1');
        assert.deepStrictEqual(calls, ['/api/v1/admin/console/models?per_page=60&provider=alpha&page=3&q=needle'], 'the asked page; nothing else passes through');
        await get('/console/models?provider=alpha&q=a&q=b&page=0');
        assert.deepStrictEqual(calls, ['/api/v1/admin/console/models?per_page=60&provider=alpha'], 'a repeated search or a page below 2 is left out');
        await get('/console/providers/beta/models?page=2');
        assert.deepStrictEqual(calls, ['/api/v1/admin/console/models?per_page=60&provider=beta&page=2'], 'a provider\'s own Models link pages too');

        // What the page draws from AI's page: chips from `providers`, links from `page`/`pages`, the rows as AI ordered them.
        answer = {
            provider: 'alpha', page: 5, pages: 200, total: 12000, found: 12000, per_page: 60, q: '', pending_known: true, sync_log: [],
            providers: [{ key: 'alpha', count: 12000, waiting: true }, { key: 'beta', count: 40, waiting: false }, { key: 'empty', count: 0, waiting: null }],
            models: Array.from({ length: 60 }, (_, i) => row('alpha', 240 + i)),
        };
        const html = await get('/console/models?provider=alpha&page=5');
        assert.strictEqual(chipsOf(html, 'Providers'), 3, 'a chip per provider AI counted, even one with no model yet');
        assert.ok(html.includes('aria-current="page">alpha <small>12000 · prices waiting</small>'), 'the shown provider, its count and its waiting prices');
        assert.ok(html.includes('href="/console/models?provider=beta">beta <small>40</small>') && html.includes('>empty <small>0 · waiting prices unknown</small>'), 'known none and unknown waiting prices stay distinct');
        assert.ok(html.includes('12040 models from 3 providers, one provider at a time.'), 'the catalogue size comes from the counts');
        assert.strictEqual(rows(html), 60, 'the page AI sent, as it is');
        assert.ok(html.indexOf('alpha-m240') < html.indexOf('alpha-m299'), 'in AI\'s order');
        assert.ok(html.includes('12000 models, 60 a page (page 5 of 200)'), 'where this page is');
        assert.ok(html.includes('<span class="exc-n">12000</span>'));
        assert.strictEqual(chipsOf(html, 'Pages of alpha'), 7, 'first, two either side, last: 1 … 3 4 5 6 7 … 200');
        for (const p of [3, 4, 6, 7, 200]) assert.ok(html.includes(`href="/console/models?provider=alpha&page=${p}"`), `a link to page ${p}`);
        assert.ok(html.includes('href="/console/models?provider=alpha"') && html.includes('aria-current="page">5</a>'), 'page 1 and the current page');
        assert.ok(!html.includes('page=100"'), 'no link for every page');
        assert.strictEqual((html.match(/class="exc-gap"/g) || []).length, 2, 'the gaps are marked');
        assert.ok(Buffer.byteLength(html) < 400 * 1024, `the page stays small (${Math.round(Buffer.byteLength(html) / 1024)} KB)`);

        // The page's data as JSON is that page, not the whole catalogue (the read that timed out): a page too big to carry
        // its JSON links to the same provider, page and search, and that link asks AI for the same page.
        answer = { ...answer, q: 'coder', models: answer.models.map((m) => ({ ...m, metadata: { description: 'd'.repeat(1500) } })) };
        const big = await get('/console/models?provider=alpha&page=5&q=coder');
        const link = /<a href="(\/console\/data\/models[^"]*)">open it on its own/.exec(big);
        assert.ok(link, 'the page links its JSON');
        assert.strictEqual(link[1], '/console/data/models?provider=alpha&amp;page=5&amp;q=coder', 'the link carries the page');
        calls.length = 0;
        const json = await fetch(`${base}${link[1].replace(/&amp;/g, '&')}`);
        assert.strictEqual(json.status, 200);
        assert.deepStrictEqual(calls, ['/api/v1/admin/console/models?per_page=60&provider=alpha&page=5&q=coder'], 'the JSON is the same page from AI');
        assert.strictEqual((await json.json()).models.length, 60);
        answer = { ...answer, q: '', models: answer.models.slice(0) };

        // A search keeps its words in the box and the links; counts that could not be read are said, not shown as none.
        const found = modelsSection({ ...answer, page: 1, pages: 2, found: 70, q: 'coder', pending_known: false, models: answer.models.slice(0, 60) });
        assert.ok(found.includes('70 of 12000 models, 60 a page (page 1 of 2)') && found.includes('value="coder"'), 'the search says what it found');
        assert.ok(found.includes('href="/console/models?provider=alpha&q=coder&page=2"'), 'the page link keeps the search');
        assert.ok(found.includes('Some waiting prices could not be counted'), 'an unknown waiting count is said');

        // A provider with no models, or a search that finds none, still shows its search and its chips.
        const empty = modelsSection({ ...answer, provider: 'empty', page: 1, pages: 1, total: 0, found: 0, models: [] });
        assert.ok(empty.includes('aria-current="page">empty') && empty.includes('class="exc-search"') && empty.includes('0 models;'), 'an empty provider page');
        assert.ok(!empty.includes('No models yet'), 'not the empty catalogue');
        // Numbers from AI are checked before they reach the markup.
        const odd = modelsSection({ ...answer, page: '"><script>x</script>', pages: 'x', found: null, total: -1 });
        assert.ok(!odd.includes('<script>') && odd.includes('60 models'), 'a malformed page falls back to what was sent');
        // Only a number or a digit string is a count: [], false or ' ' would otherwise read as 0 beside 60 shown rows.
        const typed = modelsSection({ ...answer, page: 1, pages: 1, found: [], total: false });
        assert.ok(typed.includes('<p class="exc-note">60 models;'), 'a mistyped count falls back to the rows sent');
        const blank = modelsSection({ ...answer, page: ' ', pages: '3', found: ' ', total: '120' });
        assert.ok(blank.includes('60 of 120 models, 60 a page (page 1 of 3)'), 'a digit string still counts, a blank does not');

        // On a phone (pointer: coarse) the chips, gaps and search box are 44 px: the media rule comes after every
        // same-selector min-height rule, so it wins the cascade at equal specificity.
        const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'css', 'console-ai.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const coarse = css.indexOf('@media (pointer: coarse) { .exc-chip, .exc-gap, .exc-search input[type="search"] { min-height: 44px; } }');
        assert.ok(coarse > 0, 'the coarse-pointer rule is there');
        for (const sel of ['.exc-chip', '.exc-gap', '.exc-search input[type="search"]']) {
            const re = new RegExp(`(^|})\\s*${sel.replace(/[.[\]"]/g, '\\$&')}\\s*\\{[^}]*min-height`, 'g');
            for (let m; (m = re.exec(css));) assert.ok(m.index < coarse, `${sel}'s own min-height comes before the 44 px rule`);
        }
    } finally {
        server.close();
    }
    console.log('console-models-paging: the Models page reads one provider\'s page from AI');
})().catch((err) => { console.error(err); process.exit(1); });
