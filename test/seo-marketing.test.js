'use strict';
/**
 * SEO/marketing tags (M6-1): the words people search for are in the title and meta description of every public
 * page, the home carries a WebSite SearchAction and a SoftwareApplication feature list, model and listing pages
 * carry BreadcrumbList JSON-LD, there is exactly one og:site_name, and the sitemap and llms.txt name the public
 * pages and the neighbouring OpenVibe sites with descriptive words. Signed-out callers still get the public pages;
 * a signed-in-only action (posting a deep dive) is still refused with 401 and noindex, never an indexed page.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');

const titleOf = (html) => (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
const metaOf = (html, name) => (html.match(new RegExp(`<meta name="${name}" content="([^"]*)"`)) || [])[1] || '';
const ldOf = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

// One model whose second offer is prepaid capacity no one has called yet: no price, no speed, no uptime.
const MIXED = {
    slug: 'mixed/mixed-model', canonical: 'mixed/mixed-model', name: 'Mixed Model', family: 'Mixed', variant: null, uncensored: false,
    type: 'chat', context: 8192, max_output: 4096, capabilities: { tools: false, json: false, vision: false, stream: true }, modalities: ['text'],
    description: null, requests_7d: 3, requests_today: 1, community: false,
    offers: [
        { provider: 'alpha', provider_name: 'Alpha', model: 'mixed-model', id: 'mixed/mixed-model@v1', trust: 'first-party', access: 'AUTHORIZED_WHOLESALE',
            free: false, price: { in: 1, out: 2, cached: null, per: '1M tokens', currency: 'USD' }, speed: { p50_ms: 300, p95_ms: 600 }, uptime: 0.99,
            requests_7d: 3, requests_today: 1, data_policy: null, updated_at: null },
        { provider: 'beta-box', provider_name: 'Beta box', model: 'mixed-model', id: null, trust: 'community', access: 'OWN_DEPLOYMENT',
            free: true, price: null, speed: { p50_ms: null, p95_ms: null }, uptime: null, requests_7d: 0, requests_today: 0, data_policy: null, updated_at: null },
    ],
};

(async () => {
    const ai = createFakeAi();
    (await ai.catalog()).models.push(MIXED);
    const t = await boot({ ai });
    try {
        await check('home: searched words in title and description, SearchAction and feature list in JSON-LD, one og:site_name', async () => {
            const r = await t.get('/');
            assert.strictEqual(r.status, 200);
            assert.ok(titleOf(r.text).includes('Every AI model, one account.'), titleOf(r.text));
            const desc = metaOf(r.text, 'description');
            assert.ok(desc.includes('per million tokens') && desc.includes('OpenAI-compatible'), desc);
            assert.ok(desc.length <= 160, `description clipped to 160 (got ${desc.length})`);
            const ld = ldOf(r.text);
            const site = ld.find((x) => x['@type'] === 'WebSite');
            assert.ok(site && site.potentialAction && site.potentialAction['@type'] === 'SearchAction', 'WebSite SearchAction');
            assert.ok(String(site.potentialAction.target.urlTemplate).includes('/models?q={search_term_string}'), site.potentialAction.target.urlTemplate);
            const app = ld.find((x) => x['@type'] === 'WebApplication');
            assert.ok(app && Array.isArray(app.featureList) && app.featureList.some((f) => f.includes('per million tokens')), 'featureList with live prices');
            assert.strictEqual((r.text.match(/og:site_name/g) || []).length, 1, 'exactly one og:site_name');
            assert.ok(r.text.includes('property="og:title"') && r.text.includes('name="twitter:card"'), 'OG and Twitter tags');
        });

        await check('models, pricing and api pages carry the searched terms', async () => {
            const models = await t.get('/models');
            assert.strictEqual(models.status, 200);
            assert.ok(titleOf(models.text).includes('AI Models'), titleOf(models.text));
            assert.ok(metaOf(models.text, 'description').includes('per million tokens'), metaOf(models.text, 'description'));
            const crumbs = ldOf(models.text).find((x) => x['@type'] === 'BreadcrumbList');
            assert.ok(crumbs && crumbs.itemListElement.some((i) => i.name === 'AI models & LLM prices'), 'models BreadcrumbList');

            const pricing = await t.get('/pricing');
            assert.ok(titleOf(pricing.text).includes('AI API Pricing'), titleOf(pricing.text));
            assert.ok(metaOf(pricing.text, 'description').includes('per million tokens'), metaOf(pricing.text, 'description'));

            const api = await t.get('/api');
            assert.ok(titleOf(api.text).includes('OpenAI-Compatible'), titleOf(api.text));
            assert.ok(metaOf(api.text, 'description').includes('Anthropic-compatible'), metaOf(api.text, 'description'));
        });

        await check('a model page carries breadcrumbs, live-price words and its own name as the title', async () => {
            const r = await t.get('/m/deepseek/deepseek-chat');
            assert.strictEqual(r.status, 200, r.text.slice(0, 200));
            assert.ok(titleOf(r.text).includes('DeepSeek Chat'), titleOf(r.text));
            assert.ok(metaOf(r.text, 'description').includes('per million'), metaOf(r.text, 'description'));
            const crumbs = ldOf(r.text).find((x) => x['@type'] === 'BreadcrumbList');
            assert.ok(crumbs, 'BreadcrumbList on a model page');
            assert.deepStrictEqual(crumbs.itemListElement.map((i) => i.name), ['Home', 'AI models & LLM prices', 'DeepSeek Chat']);
            assert.ok(crumbs.itemListElement[2].item.endsWith('/m/deepseek/deepseek-chat'), crumbs.itemListElement[2].item);
        });

        await check('structured data names a price, a speed or an uptime only for the offers that carry one', async () => {
            const r = await t.get('/m/mixed/mixed-model');
            assert.strictEqual(r.status, 200, r.text.slice(0, 200));
            const ld = ldOf(r.text);
            const app = ld.find((x) => x['@type'] === 'SoftwareApplication');
            assert.deepStrictEqual(app.featureList, [
                'Live price per million tokens (in and out) for 1 of 2 offers',
                'Speed measured from real requests for 1 of 2 offers',
                'Uptime measured from real requests for 1 of 2 offers',
                'One OpenAI-compatible endpoint with this exact model id',
            ]);
            const page = ld.find((x) => x['@type'] === 'WebPage');
            assert.strictEqual(page.description, 'Mixed Model: 2 live offers with price on 1, speed on 1 and uptime on 1.');
            assert.ok(!/every offer|cached/.test(JSON.stringify(ld)), 'no promise for every offer, nor a cached price no one set');

            // No priced offer and no measurement at all: none is promised, in the structured data or the description.
            const free = await t.get('/m/meta-llama/llama-3-8b-abliterated');
            assert.strictEqual(free.status, 200);
            const freeLd = ldOf(free.text);
            const freeApp = freeLd.find((x) => x['@type'] === 'SoftwareApplication');
            assert.ok(!freeApp.featureList.some((f) => /price/i.test(f)), JSON.stringify(freeApp.featureList));
            assert.ok(!/price/i.test(freeApp.description), freeApp.description);
            assert.ok(!/price/i.test(freeLd.find((x) => x['@type'] === 'WebPage').description));
            assert.ok(!/price/i.test(metaOf(free.text, 'description')), metaOf(free.text, 'description'));

            // Every offer priced with cached tokens and measured: the full claim holds and is kept.
            const full = ldOf((await t.get('/m/deepseek/deepseek-chat')).text).find((x) => x['@type'] === 'SoftwareApplication');
            assert.ok(full.featureList.includes('Live price per million tokens (in, out and cached) for every offer'), JSON.stringify(full.featureList));

            // The home speaks for every offer, so it promises a price only where an offer has one.
            const home = ldOf((await t.get('/')).text).find((x) => x['@type'] === 'WebApplication');
            assert.ok(!home.featureList.some((f) => /for every offer$|per offer$/.test(f)), JSON.stringify(home.featureList));
        });

        await check('faq, rankings, code and deep-dive titles say what people search for', async () => {
            const faq = await t.get('/faq');
            assert.ok(titleOf(faq.text).includes('FAQ'), titleOf(faq.text));
            assert.ok(ldOf(faq.text).some((x) => x['@type'] === 'FAQPage'), 'FAQPage JSON-LD stays');

            const rankings = await t.get('/rankings');
            assert.ok(titleOf(rankings.text).includes('AI Model Rankings'), titleOf(rankings.text));

            const code = await t.get('/code');
            assert.ok(titleOf(code.text).includes('GitHub Trending'), titleOf(code.text));

            const dive = await t.get('/deep-dive');
            assert.strictEqual(dive.status, 200);
            assert.ok(titleOf(dive.text).includes('Deep Research'), titleOf(dive.text));
        });

        await check('sitemap lists pricing, llms.txt links the neighbouring sites descriptively', async () => {
            const sitemap = await t.get('/sitemap.xml');
            assert.strictEqual(sitemap.status, 200);
            assert.ok(sitemap.text.includes('<loc>https://openvibe.exchange/pricing</loc>'), 'pricing in the sitemap');

            const llms = await t.get('/llms.txt');
            assert.strictEqual(llms.status, 200);
            assert.ok(llms.text.includes('https://openvibe.chat/vibe'), 'llms.txt links Chat Vibe');
            assert.ok(/side by side/.test(llms.text), 'the Chat link says what it is');
            assert.ok(llms.text.includes('https://openvibe.services'), 'llms.txt links Services');
        });

        await check('signed out, a deep dive post redirects to sign-in and a private report page is refused noindex', async () => {
            const post = await t.get('/deep-dive', { method: 'POST', form: { question: 'cheapest LLM API' } });
            assert.strictEqual(post.status, 303, `expected a sign-in redirect, got ${post.status}`);
            assert.ok(String(post.headers.get('location') || '').includes('/auth/login'), post.headers.get('location'));

            const report = await t.get('/deep-dive/00000000-0000-0000-0000-000000000000');
            assert.strictEqual(report.status, 401, `expected 401, got ${report.status}`);
            assert.ok(report.text.includes('noindex'), 'the refusal page is not indexed');
        });
    } finally {
        await done(t);
    }
})().catch((e) => { console.error(e); process.exit(1); });
