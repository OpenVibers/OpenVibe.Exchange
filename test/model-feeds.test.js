'use strict';
/**
 * Feeds of the model listing (openvibe-shared/seo.feedXml): RSS 2.0 and Atom under /feed.xml and /feed.atom, newest
 * first, advertising the same public model pages as the sitemap and llms.txt, linked from /models and llms.txt.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi, downAi } = require('./helpers/ai');

(async () => {
    const t = await boot({ ai: createFakeAi() });
    try {
        await check('RSS and Atom feeds list the public models with dated items and stable URLs', async () => {
            const rss = await t.get('/feed.xml');
            assert.strictEqual(rss.status, 200, rss.text.slice(0, 200));
            assert.match(rss.headers.get('content-type'), /application\/rss\+xml/);
            assert.strictEqual(rss.headers.get('cache-control'), 'public, max-age=300');
            assert.ok(rss.headers.get('etag'), 'the feed has an ETag');
            assert.ok(rss.text.includes('<rss version="2.0"'));
            assert.ok(rss.text.includes('<title>OpenVibe.Exchange: AI models and prices</title>'));
            assert.ok(rss.text.includes('<link>https://openvibe.exchange/models</link>'));
            assert.ok(rss.text.includes('<item><title>DeepSeek Chat</title><link>https://openvibe.exchange/m/deepseek/deepseek-chat</link>'));
            assert.ok(rss.text.includes('<guid isPermaLink="false">urn:openvibe.exchange:model:deepseek/deepseek-chat</guid>'));
            assert.ok(rss.text.includes('<description>DeepSeek · 2 offers</description>'));
            assert.ok(rss.text.includes('Gemini Old'), 'registry-only models are in the listing feed');
            assert.ok(rss.text.includes('<pubDate>'), 'dated items');
            const items = [...rss.text.matchAll(/<item><title>[^<]*<\/title><link>([^<]+)<\/link>/g)].map((m) => m[1]);
            assert.ok(items.length >= 4, `items: ${items.length}`);
            assert.strictEqual(items[0], 'https://openvibe.exchange/models/arena%2Fanonymous-silver', 'newest first');
            assert.ok(items.indexOf('https://openvibe.exchange/m/deepseek/deepseek-chat') > 0);

            const atom = await t.get('/feed.atom');
            assert.strictEqual(atom.status, 200, atom.text.slice(0, 200));
            assert.match(atom.headers.get('content-type'), /application\/atom\+xml/);
            assert.ok(atom.text.includes('<feed xmlns="http://www.w3.org/2005/Atom"'));
            assert.ok(atom.text.includes('<id>https://openvibe.exchange/models</id>'));
            assert.ok(atom.text.includes('<link rel="self" href="https://openvibe.exchange/feed.atom"/>'));
            const entries = [...atom.text.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => m[1]);
            assert.ok(entries.length >= 2, `dated Atom entries: ${entries.length}`);
            for (const entry of entries) assert.match(entry, /<updated>\d{4}-\d{2}-\d{2}T[^<]+<\/updated>/, 'every Atom entry carries its own updated date');
            assert.ok(!atom.text.includes('urn:openvibe.exchange:model:deepseek/deepseek-chat'), 'undated models stay out of Atom');
            assert.ok(atom.text.includes('<entry><id>urn:openvibe.exchange:model:qwen/qwen3-32b</id><title>Qwen3 32B</title><link href="https://openvibe.exchange/m/qwen/qwen3-32b"/><published>2026-11-06T00:00:00.000Z</published><updated>2026-11-06T00:00:00.000Z</updated>'), 'a dated model is in Atom');
            assert.ok(atom.text.includes('<updated>2026-11-11T00:00:00.000Z</updated>'), 'latest dated item');

            const cached = await t.get('/feed.xml', { headers: { 'If-None-Match': rss.headers.get('etag') } });
            assert.strictEqual(cached.status, 304, 'the feed honours If-None-Match');
        });

        await check('/models advertises the feeds and llms.txt names them', async () => {
            const page = await t.get('/models');
            assert.strictEqual(page.status, 200);
            assert.ok(page.text.includes('<link rel="alternate" type="application/rss+xml" title="OpenVibe.Exchange: newest models" href="https://openvibe.exchange/feed.xml">'));
            assert.ok(page.text.includes('<link rel="alternate" type="application/atom+xml" title="OpenVibe.Exchange: newest models" href="https://openvibe.exchange/feed.atom">'));
            const llms = await t.get('/llms.txt');
            assert.strictEqual(llms.status, 200);
            assert.ok(llms.text.includes('https://openvibe.exchange/feed.xml'));
            assert.ok(llms.text.includes('https://openvibe.exchange/feed.atom'));
        });

        await check('catalog refresh time is not a model date and does not churn the feed', async () => {
            const ai = createFakeAi();
            const firstBoot = await boot({ ai });
            let baseline, baselineAtom;
            try {
                baseline = await firstBoot.get('/feed.xml');
                baselineAtom = await firstBoot.get('/feed.atom');
            } finally { await firstBoot.close(); }
            const refreshedAi = createFakeAi();
            const original = refreshedAi.catalog.bind(refreshedAi);
            refreshedAi.catalog = async () => ({ ...(await original()), generated_at: '2026-12-18T12:00:00.000Z' });
            const second = await boot({ ai: refreshedAi });
            try {
                const rss = await second.get('/feed.xml');
                assert.strictEqual(rss.text, baseline.text, 'a refresh changing only generated_at leaves the feed identical');
                assert.strictEqual(rss.headers.get('etag'), baseline.headers.get('etag'), 'ETag does not churn on a refresh timestamp');
                const atom = await second.get('/feed.atom');
                assert.strictEqual(atom.text, baselineAtom.text, 'a generated_at-only refresh leaves the Atom feed identical');
                assert.strictEqual(atom.headers.get('etag'), baselineAtom.headers.get('etag'), 'Atom ETag does not churn');
                assert.ok(atom.text.includes('<entry>') && !atom.text.includes('<title>DeepSeek Chat</title>'), 'undated models are excluded from Atom');
                const block = (name) => {
                    const at = rss.text.indexOf(`<item><title>${name}</title>`);
                    assert.ok(at >= 0, `${name} is listed`);
                    return rss.text.slice(at, rss.text.indexOf('</item>', at) + 7);
                };
                assert.ok(!block('DeepSeek Chat').includes('<pubDate>'), 'undated models do not get an invented date');
                assert.ok(block('Qwen3 32B').includes('<pubDate>'), 'a model with its own dated offer keeps that date');
                const items = [...rss.text.matchAll(/<item><title>([^<]*)<\/title>/g)].map((m) => m[1]);
                assert.strictEqual(items[0], 'anonymous-silver', 'a genuinely new dated model outranks undated catalog entries');
            } finally { await second.close(); }
        });

        await check('an AI outage answers an honest empty feed, not a 500', async () => {
            const down = await boot({ ai: downAi });
            try {
                const rss = await down.get('/feed.xml');
                assert.strictEqual(rss.status, 200, rss.text.slice(0, 200));
                assert.ok(rss.text.includes('<title>OpenVibe.Exchange: AI models and prices</title>'));
                assert.ok(!rss.text.includes('<item>'));
                const atom = await down.get('/feed.atom');
                assert.strictEqual(atom.status, 200);
                assert.ok(!atom.text.includes('<entry>'));
            } finally { await down.close(); }
        });
    } finally {
        await t.close();
        done();
    }
})().catch((e) => { console.error(e); process.exit(1); });
