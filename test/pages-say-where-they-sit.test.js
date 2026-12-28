'use strict';
/**
 * Public pages tell a program what they are and what else OpenVibe has on them (the owner, 12-27: pages say what
 * they belong to; easy to read for a program): the home names the site's feeds and its Markdown twin carries the
 * page's heading and links; a model's page writes its dates as <time>, names its twin and the feeds, and links to
 * what else OpenVibe has on the model in the HTML the server sends.
 *   node test/pages-say-where-they-sit.test.js
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const audit = require('openvibe-shared/crawler-readability');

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

        await check('the home names the feeds, and its Markdown twin carries the page', async () => {
            const page = await t.get('/');
            assert.strictEqual(page.status, 200);
            assert.match(page.text, /<link rel="alternate" type="application\/rss\+xml"/);
            const twin = await t.get('/index.md');
            assert.strictEqual(twin.status, 200);
            assert.match(twin.headers.get('content-type'), /text\/markdown/);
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
            const problems = audit.page(page.text, { url: BASE + MODEL, type: 'tool' }).problems.map((p) => p.code);
            for (const code of ['no-markdown-link', 'no-feed-link', 'date-not-time', 'no-related-links', 'no-breadcrumbs', 'wrong-type']) assert.ok(!problems.includes(code), 'the page is not named for ' + code + ': ' + problems.join(', '));
        });
    } finally {
        await t.close();
        done();
    }
})().catch((e) => { console.error(e); process.exit(1); });
