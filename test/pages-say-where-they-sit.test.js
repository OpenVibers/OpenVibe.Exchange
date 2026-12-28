'use strict';
/**
 * Public pages tell a program what they are and what else OpenVibe has on them (the owner, 12-27: pages say what
 * they belong to; easy to read for a program): the home names the site's feeds and its Markdown twin carries the
 * page's heading and links; a model's page writes its dates as <time>, names its twin and the feeds, and links to
 * what else OpenVibe has on the model in the HTML the server sends.
 * The related links come from openvibe-shared/related, and the crawler audit from openvibe-shared/crawler-readability.
 * A pinned Shared without them must still start the app and serve every page; it just draws no related section.
 *   node test/pages-say-where-they-sit.test.js
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const elsewhere = require('../server/elsewhere');

/** A Shared module, or null when the pinned Shared does not export it. */
const optional = (id) => { try { return require(id); } catch (e) { if (e && e.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED') return null; throw e; } };
const audit = optional('openvibe-shared/crawler-readability');

const BASE = 'https://openvibe.exchange';
// A model the directory knows and the live catalog does not: its page is the registry's fact sheet.
const MODEL = '/models/arena%2Fanonymous-silver';
// What the public Search Fabric answers: rows on other sites, one on this site, one private.
const ROWS = [
    { url: 'https://openvibe.wiki/Anonymous_Silver', title: 'Anonymous Silver', type: 'wiki', snippet: 'The arena model.' },
    { url: 'https://openvibe.community/p/silver-thread', title: 'A thread on the model', type: 'thread' },
    { url: 'https://openvibe.news/stories/silver-lands', title: 'A new arena model lands', type: 'page' },
    { url: 'https://openvibe.exchange/models/arena%2Fanonymous-silver', title: 'This page again', type: 'page' },
    { url: 'https://openvibe.pics/p/1?token=abc', title: 'A private picture', type: 'pic' },
];

(async () => {
    const t = await boot({ ai: createFakeAi() });
    try {
        const asked = [];
        t.ctx.relatedFetch = async (url) => { asked.push(url); return { ok: true, json: async () => ({ results: ROWS }) }; };

        await check('a Shared without openvibe-shared/related is no section, never a stopped app', async () => {
            const notExported = () => { const e = new Error("Package subpath './related' is not defined by \"exports\""); e.code = 'ERR_PACKAGE_PATH_NOT_EXPORTED'; throw e; };
            assert.strictEqual(elsewhere.loadRelated(notExported), null);
            assert.strictEqual(elsewhere.loadRelated(() => { const e = new Error('missing'); e.code = 'MODULE_NOT_FOUND'; throw e; }), null);
            assert.throws(() => elsewhere.loadRelated(() => { throw new TypeError('a real bug'); }), /a real bug/);
            assert.strictEqual(await elsewhere.elsewhereFor(t.ctx, 'anonymous-silver', BASE + MODEL, null), '');
            // The app is up: the routes that load server/elsewhere.js (the pages and the Markdown twins) answer.
            for (const path of ['/', '/index.md', MODEL, MODEL + '.md', '/models']) assert.strictEqual((await t.get(path)).status, 200, path);
        });

        await check('the home names the feeds, and its Markdown twin carries the page', async () => {
            const page = await t.get('/');
            assert.strictEqual(page.status, 200);
            assert.match(page.text, /<link rel="alternate" type="application\/rss\+xml"/);
            const twin = await t.get('/index.md');
            assert.strictEqual(twin.status, 200);
            assert.match(twin.headers.get('content-type'), /text\/markdown/);
            assert.match(twin.text, /^# One API for every model\./m, 'the twin carries the heading the page draws');
            assert.ok((twin.text.match(/\]\((?:https:\/\/|\/)/g) || []).length >= 5, 'the twin carries the page\'s links');
            if (!audit) return;
            const problems = audit.twin({ html: page.text, markdown: twin.text, url: BASE + '/', type: 'home' }).problems.map((p) => p.code);
            for (const code of ['no-feed-link', 'markdown-twin-title', 'markdown-twin-links', 'markdown-twin-thin']) assert.ok(!problems.includes(code), 'the home is not named for ' + code + ': ' + problems.join(', '));
        });

        await check("a model's page writes its dates as <time>, names its twin and the feeds, and links to the rest of OpenVibe", async () => {
            const page = await t.get(MODEL);
            assert.strictEqual(page.status, 200, page.text.slice(0, 300));
            assert.match(page.text, /<link rel="alternate" type="text\/markdown" href="[^"]*anonymous-silver\.md">/);
            assert.match(page.text, /<link rel="alternate" type="application\/rss\+xml"/);
            assert.match(page.text, /<dt>First seen<\/dt><dd><time datetime="2026-11-11T00:00:00Z">2026-11-11T00:00:00Z<\/time><\/dd>/);
            assert.match(page.text, /seen <time datetime="2026-11-11T00:00:00Z">/);
            const app = [...page.text.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).find((n) => n['@type'] === 'SoftwareApplication');
            assert.deepStrictEqual([app.name, app.applicationCategory], ['anonymous-silver', 'DeveloperApplication']);
            assert.match(page.text, /"BreadcrumbList"/, 'the page says where it sits');
            if (!elsewhere.available) {
                // The pinned Shared has no openvibe-shared/related yet: the page is whole, with no section and no lookup.
                assert.ok(!/data-ov-related data-ov-ssr/.test(page.text), 'no server-drawn section without the module');
                assert.strictEqual(asked.length, 0, 'nothing is asked of the Search Fabric');
                assert.strictEqual((await t.get(MODEL + '.md')).status, 200);
                return;
            }
            assert.match(page.text, /<link id="ov-related-css" rel="stylesheet" href="[^"]*\/shared\/ov-related\.css/);
            const section = page.text.match(/<section class="ovrl" data-ov-related data-ov-ssr[\s\S]*?<\/section>/);
            assert.ok(section, 'the section is in the HTML the server sends');
            assert.strictEqual((section[0].match(/<li>/g) || []).length, 3, 'three rows on other sites');
            for (const href of ['https://openvibe.wiki/Anonymous_Silver', 'https://openvibe.community/p/silver-thread', 'https://openvibe.news/stories/silver-lands']) assert.ok(section[0].includes('href="' + href + '"'), 'links to ' + href);
            assert.ok(!section[0].includes('href="https://openvibe.exchange'), 'never a card for this site');
            assert.ok(!section[0].includes('token='), 'never a link carrying a secret');
            assert.ok(asked.some((u) => u.startsWith('https://openvibe.network/api/frame/query?q=anonymous-silver')), 'the rows come from the public Search Fabric');
            const twin = await t.get(MODEL + '.md');
            assert.strictEqual(twin.status, 200);
            assert.ok(twin.text.includes('https://openvibe.wiki/Anonymous_Silver'), 'the twin carries the relatives too');
            if (!audit) return;
            const problems = audit.page(page.text, { url: BASE + MODEL, type: 'tool' }).problems.map((p) => p.code);
            for (const code of ['no-markdown-link', 'no-feed-link', 'date-not-time', 'no-related-links', 'no-breadcrumbs', 'wrong-type']) assert.ok(!problems.includes(code), 'the page is not named for ' + code + ': ' + problems.join(', '));
        });
    } finally {
        await t.close();
        done();
    }
})().catch((e) => { console.error(e); process.exit(1); });
