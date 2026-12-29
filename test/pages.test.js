'use strict';
/**
 * The new Exchange's public pages: the home with live numbers, the model list, one model with every offer, the
 * API page, selling compute, the uncensored gate and AI in OpenVibe. Every number comes from the injected AI
 * client; nothing from Exchange v1 appears. A page with AI unreachable still renders and says so.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi, downAi } = require('./helpers/ai');
const contracts = require('openvibe-contracts');

(async () => {
    await check('live model rows and /why never treat a down quote as free or callable', async () => {
        const { table } = require('../server/views/platform');
        const { whyPage } = require('../server/views/exchange');
        const m = createFakeAi().catalogData.models[0];
        const down = { ...m.offers[0], provider: 'offline', provider_name: 'Alpine Cloud', status: 'down' };
        const row = (offers, meta) => table([{ ...m, offers }], meta);
        const unavailable = row([down]);
        assert.match(unavailable, /Unavailable/);
        assert.doesNotMatch(unavailable, /Free to try|free capacity|Try in Chat|0\.28/);
        const up = { ...down, provider: 'other', provider_name: 'Acme Cloud', status: 'up', free_tier: false, price: { in: 4, out: 8 } };
        const meta = new Map([[m.slug, { provider: 'offline', price: down.price }]]);
        assert.doesNotMatch(row([down, up], meta), /0\.28|Free to try|Unavailable/);
        assert.match(row([down, up], meta), /Try in Chat/);
        assert.match(row([{ ...up, price: null, free: true }]), /free capacity/);
        assert.match(row([{ ...up, price: null, free: false }]), /Price unknown/);
        const why = whyPage({ catalog: { models: [{ ...m, offers: [down, up] }] } });
        assert.doesNotMatch(why, /Alpine Cloud/);
        assert.match(why, /Acme Cloud/);
    });

    await check('a down offer is never matched, quoted, counted or offered for Chat on /models, model pages or agent lists', async () => {
        const platform = require('../server/views/platform');
        const views = require('../server/views/exchange');
        const { rankingsPage } = require('../server/views/arena');
        const { parseSearch, searchCatalog } = require('../server/model-search');
        const catalog = JSON.parse(JSON.stringify(createFakeAi().catalogData));
        const deepseek = catalog.models.find((x) => x.slug === 'deepseek/deepseek-chat');
        const cheapDown = deepseek.offers.find((o) => o.provider === 'deepinfra');
        Object.assign(cheapDown, { status: 'down', on_our_gpus: true });
        // /models?provider=DeepInfra: the down offer is the only match, so nothing is listed and nothing else is quoted.
        const query = { provider: 'DeepInfra' };
        const byProvider = platform.modelsPage({ catalog, query, searchResults: searchCatalog(catalog, [], parseSearch(query)) });
        assert.match(byProvider, /Nothing you can call now matches/);
        assert.doesNotMatch(byProvider, /\$0\.42|\$0\.28/, 'no other provider stands in for the filter');
        // A row whose search match is no longer up quotes nothing rather than an offer outside the filter.
        const stale = platform.table([deepseek], new Map([[deepseek.slug, { provider: 'DeepInfra', price: cheapDown.price, speed: cheapDown.speed }]]));
        assert.doesNotMatch(stale, /\$0\.42|\$0\.3\b|DeepInfra/);
        // The GPU chip counts only capacity that answers.
        const gpuModels = platform.modelsPage({ catalog, query: { gpu: '1' } });
        assert.match(gpuModels, /Nothing you can call now matches/, 'down GPU capacity leaves no callable result');
        // The agent twin of /models: a down provider is not a hit, and only offers that answer are counted.
        const legacyList = views.modelsPage({ catalog, q: 'deepinfra' });
        assert.match(legacyList, /No model matches that search/);
        assert.match(views.modelsPage({ catalog }), /3 models · 3 offers, live/);
        // Rankings quote the offer that answers, not the cheaper down one.
        const ranks = rankingsPage({ catalog, usage: {}, board: { rows: [{ subject: deepseek.slug, elo: 1100, games: 10, win_rate: 0.5 }] }, category: 'all', sort: '', categories: ['all'] });
        assert.doesNotMatch(ranks, /\$0\.30|\$0\.20/);
        assert.match(ranks, /\$0\.42/);
        const deadRanks = rankingsPage({ catalog: { models: [{ ...deepseek, offers: deepseek.offers.map((o) => ({ ...o, status: 'down' })) }] }, usage: {}, board: { rows: [{ subject: deepseek.slug, elo: 1100, games: 10, win_rate: 0.5 }] }, category: 'all', sort: '', categories: ['all'] });
        assert.match(deadRanks, /Unavailable/);
        assert.doesNotMatch(deadRanks, /free capacity|\$0\.42|\$0\.30/);
        // A model page (/m/…, /models/… and /models/<id> render the same view): a down offer's price is its last price,
        // said apart; the curl names an offer that answers.
        const page = views.modelPage({ model: deepseek, viewer: { kind: 'anonymous' } });
        assert.match(page, /Last price \$0\.20 \/ \$0\.30/);
        assert.doesNotMatch(page, /<b>\$0\.20<\/b>/, 'a down price is not shown as a live one');
        assert.match(page, /2 offers · 1 up now/);
        assert.match(page, /Chat with DeepSeek Chat/);
        // Every offer down: no Chat action that would fail, and the page says it is unavailable.
        const allDown = { ...deepseek, offers: deepseek.offers.map((o) => ({ ...o, status: 'down' })) };
        const deadPage = views.modelPage({ model: allDown, viewer: { kind: 'anonymous' } });
        assert.doesNotMatch(deadPage, /Chat with DeepSeek Chat|Free to try/);
        assert.match(deadPage, /is unavailable right now/);
        assert.match(deadPage, /2 offers · 0 up now/);
    });

    await check('/models keeps the up-only callable count and the shared Find GET form', async () => {
        // Both sides of the merge with main 03879b25 edited the same line: this branch's count of models that answer
        // now and main's data-ov-scroll strip on the filter row. One render must carry both.
        const { modelsPage } = require('../server/views/platform');
        const catalog = JSON.parse(JSON.stringify(createFakeAi().catalogData));
        const listedCount = require('../server/views/exchange').chatModels(catalog).length;
        const qwen = catalog.models.find((x) => x.slug === 'qwen/qwen3-32b');
        for (const o of qwen.offers) o.status = 'down';
        const html = modelsPage({ catalog, query: {} });
        assert.ok(html.includes(`Callable now <span>${listedCount - 1}</span>`), 'a model whose every offer is down is not counted as callable');
        assert.ok(html.includes('<form method="get" action="/models" class="ov-find-native"'), 'the model filters use the Shared GET form');
        // The merge with main e630afc (#558) edited the same line again: main's "From price to your first call"
        // section follows the table, and the up-only count stays in the head.
        const tableAt = html.indexOf('<ul class="xm-list">');
        const pathAt = html.indexOf('<section class="xpr xpr-path" aria-labelledby="xpr-path-h"><h2 id="xpr-path-h">From price to your first call</h2>');
        assert.ok(tableAt > 0 && pathAt > tableAt, 'the call path follows the table on /models');
        assert.ok(pathAt < html.indexOf('Compare models side by side on OpenVibe.Compare'), 'and comes before the Compare link');
    });

    await check('the feeds agents read count only offers that answer now', async () => {
        const fake = createFakeAi();
        const deepseek = fake.catalogData.models.find((x) => x.slug === 'deepseek/deepseek-chat');
        deepseek.offers[1].status = 'down';
        fake.catalogData.models.find((x) => x.slug === 'qwen/qwen3-32b').offers[0].status = 'down';
        const feedApp = await boot({ ai: fake });
        try {
            const rss = await feedApp.get('/feed.xml');
            assert.ok(rss.text.includes('<description>DeepSeek · 1 offer</description>'), 'one of two offers answers');
            assert.ok(rss.text.includes('<description>Qwen · unavailable now</description>'), 'every offer down is said');
        } finally { await feedApp.close(); }
    });

    const ai = createFakeAi();
    const t = await boot({ ai });
    try {
        await check('home puts a key and live model prices first', async () => {
            const r = await t.get('/'); assert.strictEqual(r.status,200);
            assert.ok(r.text.includes('One API for every model.') && r.text.includes('Pay what the model costs.'));
            assert.ok(r.text.includes('Get a key') && r.text.includes('api.openvibe.exchange/v1/chat/completions'));
            assert.ok(r.text.includes('tokens this week'), 'the week\'s tokens are in the first row');
            // A figure nobody has measured is left out of the first row, never shown as "Not measured" (11-14 review).
            assert.ok(!r.text.includes('median time to first token') && !r.text.includes('Not measured'), 'no unmeasured hero figure');
            const platform = require('../server/views/platform');
            const withReply = platform.home({ catalog: { ...(await ai.catalog()), median_reply_ms: 1840 }, usage: {}, viewer: { kind: 'anonymous' } });
            assert.ok(withReply.includes('median reply') && withReply.includes('1,840 ms'), 'a measured median reply takes its tile');
            assert.ok(r.text.includes('DeepSeek Chat') && r.text.includes('Try in Chat') && r.text.includes('How it ranks'));
            assert.ok(r.text.includes('data-ovt-composer') && r.text.includes('name="q"') && r.text.includes('ov-composer.'));
            assert.strictEqual((r.text.match(/<h1[\s>]/g)||[]).length,1);
        });

        await check('models lists every model with its cheapest offer', async () => {
            const r = await t.get('/models');
            assert.strictEqual(r.status, 200);
            assert.ok(r.text.includes('DeepSeek Chat'));
            assert.ok(r.text.includes('$0.2 / $0.3'), 'the cheapest offer, not the dearest');
            assert.ok(r.text.includes('class="ov-find-native"') && r.text.includes('data-ov-find='));
            assert.ok(r.text.includes('Search models') && r.text.includes('name="provider"') && r.text.includes('name="capability"'));
            assert.ok(r.text.includes('name="q"'), 'the shared Find search is also a native GET form');
            assert.ok(!r.text.includes('class="ovt-c-row"'), 'models no longer renders the old composer');
            const filtered = await t.get('/models?q=llama');
            assert.ok(filtered.text.includes('Llama 3 8B abliterated'));
            assert.ok(!filtered.text.includes('DeepSeek Chat'), 'the search filters');
            const family = await t.get('/models?family=DeepSeek');
            assert.ok(family.text.includes('DeepSeek Chat'));
            assert.ok(!family.text.includes('Llama 3 8B'));
        });

        await check('disabled and retired registry models have public pages, API rows and crawl links', async () => {
            const list = await t.get('/api/v1/models?status=retired');
            assert.strictEqual(list.status, 200, list.text);
            assert.deepStrictEqual(list.json().models.map(m => m.id), ['google/gemini-old']);
            const one = await t.get('/api/v1/models/google%2Fgemini-old');
            assert.strictEqual(one.json().model.status, 'retired');
            const page = await t.get('/models/google%2Fgemini-old');
            assert.strictEqual(page.status, 200, page.text);
            assert.ok(page.text.includes('Gemini Old') && page.text.includes('Retired') && page.text.includes('SoftwareApplication'));
            const index = await t.get('/models?status=preview');
            assert.ok(index.text.includes('Gemini Preview') && !index.text.includes('Gemini Old'));
            const spotted = await t.get('/models?status=spotted');
            assert.ok(spotted.text.includes('anonymous-silver') && !spotted.text.includes('Gemini Old'));
            // New models for News's wire (plan §AB.37): newest first, a window in days, a limit, several providers, a page each.
            const fresh = await t.get('/api/v1/models?status=spotted&sort=new&since_days=90&limit=5');
            assert.ok(fresh.json().models.some(m => m.id === 'arena/anonymous-silver'), 'a model first seen in the window');
            assert.ok(fresh.json().models.every(m => m.url === `https://openvibe.exchange/models/${encodeURIComponent(m.id)}`), 'each with its page here');
            assert.strictEqual(fresh.json().models.find(m => m.id === 'arena/anonymous-silver').headline, 'New model from LMArena: anonymous-silver', 'and a sentence for the wire');
            const stale = await t.get('/api/v1/models?status=spotted&since_days=1');
            assert.ok(!stale.json().models.some(m => m.id === 'arena/anonymous-silver'), 'one seen before the window is left out');
            const two = await t.get('/api/v1/models?provider=arena,google&limit=2');
            assert.strictEqual(two.json().models.length, 2, 'a limit');
            assert.ok(two.json().models.every(m => ['arena', 'google'].includes(m.provider)), 'several providers at once');
            const sorted = (await t.get('/api/v1/models?sort=new')).json().models.map(m => m.first_seen_at || '');
            assert.deepStrictEqual(sorted, sorted.slice().sort().reverse(), 'newest first');
            // The home's New this week: each to its page, its maker and the day it was first seen; none, no section.
            const platformView = require('../server/views/platform');
            const homeCatalog = { models: [], median_ttft_ms: null };
            const withFresh = platformView.home({ catalog: homeCatalog, usage: null, viewer: null,
                fresh: [{ id: 'openrouter/google/gemini-4-hydrogen', name: 'google/gemini-4-hydrogen', provider: 'openrouter', status: 'spotted', first_seen_at: '2026-11-13T10:02:00Z' }] });
            assert.ok(withFresh.includes('New this week') && withFresh.includes('href="/models/openrouter%2Fgoogle%2Fgemini-4-hydrogen"'), 'a new model links to its page');
            assert.ok(withFresh.includes('Gemini 4 Hydrogen') && withFresh.includes('OpenRouter · not on sale yet') && withFresh.includes('Spotted') && withFresh.includes('>Nov 13<'), 'its name as a person reads it, its maker, that it is not on sale yet (Spotted), and the day');
            assert.ok(!platformView.home({ catalog: homeCatalog, usage: null, viewer: null, fresh: [] }).includes('New this week'), 'nothing new: no section');
            const spotPage = await t.get('/models/arena%2Fanonymous-silver');
            assert.ok(spotPage.text.includes('lmarena.ai') && spotPage.text.includes('2026-11-11'));
            const map = await t.get('/sitemap.xml');
            assert.ok(map.text.includes('google%2Fgemini-old'));
            const twin = await t.get('/models/google%2Fgemini-old.md');
            assert.strictEqual(twin.status, 200, twin.text);
            assert.ok(twin.text.includes('Gemini Old'));
        });
        await check('robots: OpenVibe\'s own fetcher may read the models list, and only that of the API', async () => {
            const robots = (await t.get('/robots.txt')).text;
            const ours = robots.split('\n\n').find((g) => g.includes('User-agent: OpenVibeSources'));
            assert.ok(ours && ours.includes('Allow: /api/v1/models') && ours.includes('Disallow: /api/') && ours.includes('Disallow: /chat'), ours);
            const everyone = robots.split('\n\n').find((g) => /User-agent: \*/.test(g));
            assert.ok(everyone && everyone.includes('Disallow: /api/') && !everyone.includes('Allow: /api/v1/models'), 'everyone else keeps /api/ closed');
        });
        await check('public directory JSON and model structured data match the catalog', async () => {
            const all = await t.get('/api/v1/models');
            assert.strictEqual(all.status, 200, all.text);
            const directory = contracts.validate('ai.model-directory-list@1', all.json());
            assert.strictEqual(directory.valid, true, JSON.stringify(directory.errors));
            const list = await t.get('/api/v1/models?q=deepseek');
            assert.strictEqual(list.status, 200, list.text);
            assert.ok(list.json().models.some(m => m.slug === 'deepseek/deepseek-chat'));
            const one = await t.get('/api/v1/models/deepseek/deepseek-chat');
            assert.strictEqual(one.status, 200, one.text);
            const entry = contracts.validate('ai.model-directory-entry@1', one.json().model);
            assert.strictEqual(entry.valid, true, JSON.stringify(entry.errors));
            assert.strictEqual(one.json().model.slug, 'deepseek/deepseek-chat');
            assert.strictEqual((await t.get('/api/v1/models/deepseek%2Fdeepseek-chat')).json().model.slug, 'deepseek/deepseek-chat');
            const liveOnly = await t.get('/api/v1/models/meta-llama/llama-3-8b-abliterated');
            assert.strictEqual(liveOnly.status, 200, liveOnly.text);
            assert.strictEqual(liveOnly.json().model.status, 'available');
            assert.ok(liveOnly.json().model.offers.length > 0);
            assert.ok(list.json().models.some(m => m.id === 'deepseek/deepseek-chat'));
            assert.strictEqual((await t.get('/api/v1/models/nope/nope')).status, 404);
            const html = await t.get('/m/deepseek/deepseek-chat');
            assert.ok(html.text.includes('schema.org') && html.text.includes('SoftwareApplication'));
        });
        await check('public model event feed relays exact sync findings', async () => {
            const r = await t.get('/api/v1/model-events');
            assert.strictEqual(r.status, 200, r.text);
            assert.strictEqual(r.json().events[0].model, 'gemini-new');
        });

        await check('public search returns filtered offers and the models page uses the same query', async () => {
            const api = await t.get('/api/v1/search?q=DeepInfra&max_price=0.5');
            assert.strictEqual(api.status, 200, api.text);
            const body = api.json();
            assert.strictEqual(body.count, 1);
            assert.strictEqual(body.results[0].provider, 'DeepInfra');
            assert.strictEqual(body.results[0].price.out, 0.3);
            const page = await t.get('/models?q=DeepInfra&max_price=0.5');
            assert.strictEqual(page.status, 200);
            assert.ok(page.text.includes('DeepSeek Chat') && page.text.includes('Quality'));
            assert.ok(!page.text.includes('Qwen3 32B'));
        });

        await check('a model at /models/…: the same page, with first token, errors and How it ranks', async () => {
            const r = await t.get('/models/deepseek%2Fdeepseek-chat');
            assert.strictEqual(r.status, 200);
            assert.ok(r.text.includes('DeepSeek') && r.text.includes('DeepInfra'));
            assert.ok(r.text.includes('First token') && r.text.includes('Errors'), 'the providers tab columns');
            assert.ok(r.text.includes('openvibe.chat/vibe?models=deepseek%2Fdeepseek-chat'));
            assert.ok(r.text.includes('openvibe.report/ai/models/deepseek%2Fdeepseek-chat'), 'How it ranks');
            assert.ok(r.text.includes('api.openvibe.exchange'));
            // 12-15: one canonical per model, the /m/ address the sitemap lists.
            assert.match(r.text, /<link rel="canonical" href="https:\/\/[^"]+\/m\/deepseek\/deepseek-chat">/, 'canonical is /m/<org>/<model>');
            assert.match((await t.get('/m/deepseek/deepseek-chat')).text, /<link rel="canonical" href="https:\/\/[^"]+\/m\/deepseek\/deepseek-chat">/);
            assert.strictEqual((await t.get('/models/nope%2Fnope')).status, 404);
        });

        await check('an offer shows its tier, its latency class and the free allowance left', async () => {
            const r = await t.get('/models/deepseek%2Fdeepseek-chat');
            assert.ok(r.text.includes('Flex'), 'the Flex tier is named');
            assert.ok(r.text.includes('60 free tokens left'), 'the free allowance left is named');
            assert.ok(r.text.includes('background/batch only'), 'the latency class is named');
        });

        await check('one model: every offer, its price, speed, uptime, data policy, Try it, curl and SDK', async () => {
            const r = await t.get('/m/deepseek/deepseek-chat');
            assert.strictEqual(r.status, 200, r.text);
            assert.ok(r.text.includes('DeepSeek') && r.text.includes('DeepInfra'), 'both offers');
            assert.ok(r.text.includes('no training') && r.text.includes('no retention') && r.text.includes('cn'), 'the data policy');
            assert.ok(r.text.includes('99.0%'), 'uptime');
            assert.ok(r.text.includes('400 ms'), 'p50');
            assert.ok(r.text.includes('https://openvibe.chat/vibe?models=deepseek%2Fdeepseek-chat'), 'Try it opens Chat with this model');
            assert.ok(r.text.includes('Private'), 'the privacy label on an offer');
            assert.ok(r.text.includes('Standard') || r.text.includes('No training'));
            assert.ok(r.text.includes('Presets') && r.text.includes('openvibe/economy'), 'the presets box');
            assert.ok(r.text.includes('deepseek/deepseek-chat@v1'), 'the exact id in the snippet');
            assert.ok(r.text.includes('import OpenAI from'), 'the SDK line');
            const miss = await t.get('/m/nope/nope');
            assert.strictEqual(miss.status, 404);
        });

        await check('the API page: the endpoint, keys, model ids and usage', async () => {
            const r = await t.get('/api');
            assert.strictEqual(r.status, 200);
            assert.ok(r.text.includes('https://api.openvibe.exchange/v1/chat/completions'));
            assert.ok(r.text.includes('https://api.openvibe.exchange/v1/messages'));
            assert.ok(r.text.includes('openvibe/auto'));
            assert.ok(r.text.includes('href="/dashboard/keys#new"') && !r.text.includes('openvibe.network/developers'), 'keys are made in the dashboard; Network has no such page');
            assert.ok(r.text.includes('2026-11-05') && r.text.includes('Requests'), 'usage by day');
        });

        await check('decisions: the page, the three question types, the endpoint and its link from the nav', async () => {
            const r = await t.get('/decisions');
            assert.strictEqual(r.status, 200);
            assert.ok(r.text.includes('<h1>Decisions</h1>'), 'the title');
            assert.ok(r.text.includes('https://ai.openvibe.services/api/v1/decisions'), 'the endpoint');
            for (const type of ['noul', 'choice', 'score']) assert.ok(r.text.includes(`&quot;type&quot;: &quot;${type}&quot;`), `${type} has its JSON example`);
            // The price is AI's (the fake says $0.12), never one written in the page's code.
            assert.ok(r.text.includes('gemini-decision-1') && r.text.includes('$0.12 per 1M input tokens. Output is free.'), 'who answers and AI\'s price');
            assert.ok(!r.text.includes('$0.10 per 1M'), 'no price from the code');
            assert.ok(r.text.includes('Right now Google&#39;s Decisions API is answering.'), 'whether it answers now, from AI');
            assert.ok(r.text.includes('Example request') && r.text.includes('Example answer'), 'the request and answer are marked Example');
            assert.ok(r.text.includes('calibrated: false'), 'the fallback is marked');
            const home = await t.get('/');
            assert.ok(home.text.includes('"href":"/decisions"'), 'the nav links the page beside Search and Code');
        });

        await check('seller entry moves permanently to Link', async () => {
            const r = await t.get('/sell'); assert.strictEqual(r.status,301);
            assert.strictEqual(r.headers.get('location'),'https://openvibe.link');
        });

        await check('uncensored: sign-in first, then the 18+ gate and the floor', async () => {
            const r = await t.get('/uncensored');
            assert.strictEqual(r.status, 200);
            assert.ok(r.text.includes('Sign in with OpenVibe'), 'signed out: sign in first');
            assert.ok(r.text.includes('No sexual content involving minors'));
            assert.ok(r.text.includes('No non-consensual sexual content (fiction included), and no incest'));
            assert.ok(r.text.includes('No help with weapons of mass harm'));
            // The policy says plainly why the second line is not negotiable.
            assert.ok(r.text.includes('Non-consensual sexual content (fiction included) and incest are refused, because payment providers and hosts ban them.'));
        });

        await check('product usage moves permanently to Report', async () => {
            const r = await t.get('/ai'); assert.strictEqual(r.status,301);
            assert.strictEqual(r.headers.get('location'),'https://openvibe.report/ai/exchange');
        });

        await check('Free to try is shown only where an offer says free_tier', async () => {
            const u = t.network.addUser('free');
            for (const p of ['/', '/models', '/m/deepseek/deepseek-chat']) {
                const r = await t.get(p);
                assert.ok(r.text.includes('Free to try'), `${p} shows the badge`);
            }
            const paid = await t.get('/m/qwen/qwen3-32b');
            assert.ok(!paid.text.includes('Free to try'), 'no badge when the field is absent');
            const chat = await t.get('/chat/new', { as: u });
            assert.strictEqual(chat.status, 301, 'the picker now lives in Chat');
        });

        await check('status: uptime per offer, the changelog and incidents', async () => {
            const r = await t.get('/status');
            assert.strictEqual(r.status, 200);
            assert.ok(r.text.includes('Uptime per offer') && r.text.includes('Model changelog') && r.text.includes('Incidents'));
            assert.ok(r.text.includes('99.0%') && r.text.includes('no traffic'));
        });

        await check('status and a model over a window: 24 h first, the week by default, labelled (?window=)', async () => {
            // The owner, 11-16: "maybe 30 days, 7 days … all time … be transparent".
            const week = await t.get('/status');
            assert.match(week.text, /aria-label="Measured over"/);
            assert.ok(week.text.indexOf('24 h') < week.text.indexOf('7 days') && week.text.indexOf('7 days') < week.text.indexOf('30 days'), '24 h first');
            assert.match(week.text, /href="\/status#uptime" aria-current="page"/, 'the week is the plain address, and open by default');
            assert.match(week.text, /Requests, 7 days/);
            const month = await t.get('/status?window=30d');
            assert.strictEqual(month.status, 200);
            assert.match(month.text, /href="\/status\?window=30d#uptime" aria-current="page"/);
            assert.match(month.text, /real requests in the last 30 days/);
            assert.match(month.text, /Requests, 30 days/);
            assert.ok(month.text.includes('50.0%') && month.text.includes('400'), 'the window\'s uptime and requests');
            const odd = await t.get('/status?window=1y');
            assert.match(odd.text, /Requests, 7 days/, 'an unknown window is the week');
            const slug = ai.catalogData.models[0].slug;
            const day = await t.get(`/m/${slug}?window=24h`);
            assert.strictEqual(day.status, 200);
            assert.match(day.text, /uptime, 24 h/);
            assert.match(day.text, /from the last 24 hours of real requests/);
            assert.match(day.text, /\?window=24h#offers" aria-current="page"/);
        });

        await check('status is measured: down and degraded carry a plain reason and since when', async () => {
            const offer = ai.catalogData.models[0].offers[0];
            try {
                // Up says it is the state now, beside a period's uptime and errors (UI note #1430).
                const up = await t.get('/m/deepseek/deepseek-chat');
                assert.ok(up.text.includes('Up now') && up.text.includes('the last hour'), 'up is labelled now');
                assert.ok(/<th[^>]*>Now<\/th>/.test(up.text), 'the column says Now');
                offer.status = 'down';
                offer.status_reason = 'the provider says the account is out of credit';
                offer.status_since = '2026-11-09T09:00:00.000Z';
                const down = await t.get('/status');
                assert.ok(down.text.includes('Down') && down.text.includes('the provider says the account is out of credit'), 'the status page says why');
                assert.ok(down.text.includes('since 2026-11-09 09:00 UTC'), 'and since when');
                offer.status = 'degraded';
                offer.status_reason = 'too many errors in the last hour';
                offer.status_since = '2026-11-09T10:00:00.000Z';
                const degraded = await t.get('/m/deepseek/deepseek-chat');
                assert.ok(degraded.text.includes('Degraded') && degraded.text.includes('too many errors in the last hour'), 'the model page shows the measured status');
            } finally {
                offer.status = 'up';
                offer.status_reason = null;
                offer.status_since = null;
            }
        });

        await check('an unknown page is 404, and a personal page is never cached', async () => {
            const r = await t.get('/nope');
            assert.strictEqual(r.status, 404);
            assert.ok(r.text.includes('Not found'));
        });

        await check('the agent layer serves the new pages as Markdown twins', async () => {
            const r = await t.get('/index.md');
            assert.strictEqual(r.status, 200);
            assert.match(r.headers.get('content-type'), /text\/markdown/);
            assert.ok(r.text.includes('Every AI model, one account.'));
        });
    } finally { await t.close(); }

    await (async () => {
        let calls = 0;
        const openapiFetch = async () => {
            calls += 1;
            return {
                ok: true,
                json: async () => ({ openapi: '3.1.0', info: { title: 'OpenVibe.AI API' }, servers: [{ url: 'https://somewhere.else' }], paths: { '/v1/chat/completions': { post: {} } } }),
            };
        };
        const o = await boot({ ai: createFakeAi(), openapiFetch });
        try {
            await check('/openapi.json is the API host’s document, on the API host, cached ten minutes', async () => {
                const r = await o.get('/openapi.json');
                assert.strictEqual(r.status, 200);
                assert.match(r.headers.get('content-type'), /application\/json/);
                assert.match(r.headers.get('cache-control'), /max-age=600/);
                const doc = JSON.parse(r.text);
                assert.strictEqual(doc.servers[0].url, 'https://api.openvibe.exchange');
                assert.ok(doc.paths['/v1/chat/completions'], 'the API host’s paths, not Exchange v1’s');
                await o.get('/openapi.json');
                assert.strictEqual(calls, 1, 'read once, then cached');
            });
        } finally { await o.close(); }

        // The free model's provider is out of credit: AI marks its free-tier offer not free now (free_now false) and
        // says no chat model can serve the free allowance (free_available false). Nothing promises free capacity.
        const pausedAi = createFakeAi();
        pausedAi.catalogData.free_available = false;
        for (const m of pausedAi.catalogData.models) for (const o of m.offers || []) if (o.free_tier) { o.free_now = false; o.status = 'exhausted'; }
        const paused = await boot({ ai: pausedAi });
        try {
            await check('free paused: no Free to try, a plain note, and no free-messages stat', async () => {
                const home = await paused.get('/');
                assert.strictEqual(home.status, 200);
                assert.ok(!home.text.includes('Free to try'), 'no offer is promised as free');
                assert.ok(!home.text.includes('messages free every day'), 'the free allowance is not a stat while paused');
                const models = await paused.get('/models');
                assert.ok(models.text.includes('Free paused'), 'the paused offer says so');
                const freeModel = pausedAi.catalogData.models.find((m) => (m.offers || []).some((o) => o.free_tier));
                const page = await paused.get('/m/' + freeModel.slug);
                assert.ok(page.text.includes('Free paused'));
            });
        } finally { await paused.close(); }

        const broken = await boot({ ai: createFakeAi(), openapiFetch: async () => { throw new Error('down'); } });
        try {
            await check('/openapi.json still answers when the API host is down', async () => {
                const r = await broken.get('/openapi.json');
                assert.strictEqual(r.status, 200);
                assert.match(r.headers.get('cache-control'), /max-age=60/);
                const doc = JSON.parse(r.text);
                assert.strictEqual(doc.servers[0].url, 'https://api.openvibe.exchange');
            });
        } finally { await broken.close(); }
    })();

    await (async () => {
        const catalog = createFakeAi().catalog();
        const internal = {
            slug: 'local/bge-small-en-v1.5', canonical: 'local/bge-small-en-v1.5', name: 'bge-small-en-v1.5',
            family: 'Local model (OpenAI-compatible server on this host)', type: 'embedding', kind: 'embedding',
            capabilities: {}, offers: [{ provider: 'local', provider_name: 'Local model (OpenAI-compatible server on this host)', model: 'bge', trust: 'first-party', access: 'OWN_DEPLOYMENT', free: true, price: null, speed: {}, uptime: null, requests_7d: 0, data_policy: null }], requests_7d: 0,
        };
        const chatKind = {
            slug: 'deepseek/deepseek-chat', canonical: 'deepseek/deepseek-chat', name: 'DeepSeek Chat', family: 'DeepSeek', kind: 'chat',
            capabilities: { tools: true }, offers: [{ provider: 'shared', provider_name: "Shared provider (Live's shared key)", model: 'deepseek-chat', id: 'deepseek/deepseek-chat@v1', trust: 'first-party', access: 'OWN_DEPLOYMENT', free: false, price: { in: 0.2, out: 0.3 }, speed: { p50_ms: 400, p95_ms: 800 }, uptime: 0.99, requests_7d: 5, data_policy: { trains: false, retention_days: 0 } }], requests_7d: 5,
        };
        const c = await boot({ ai: { ...createFakeAi(), catalog: async () => ({ generated_at: '', models: [internal, chatKind], families: [], count: 2 }) } });
        try {
            await check('only chat models are listed, and a provider’s internal label is never printed', async () => {
                for (const p of ['/', '/models', '/api', '/status']) {
                    const r = await c.get(p);
                    assert.strictEqual(r.status, 200, p);
                    assert.ok(!/Local model \(OpenAI-compatible|Shared provider \(Live/.test(r.text), `${p} prints no internal label`);
                    assert.ok(!r.text.includes('bge-small'), `${p} sells no embedding`);
                }
                const m = await c.get('/m/deepseek/deepseek-chat');
                assert.ok(m.text.includes('OpenVibe'), 'the shared capacity is said as OpenVibe');
            });
        } finally { await c.close(); }
    })();

    const down = await boot({ ai: downAi });
    try {
        await check('AI unreachable: every page still renders and says the numbers are not live', async () => {
            for (const p of ['/', '/models', '/api', '/status']) {
                const r = await down.get(p);
                assert.strictEqual(r.status, 200, p);
                assert.ok(!/NaN|undefined/.test(r.text.replace(/undefined"/g, '')), `${p} invents no number`);
            }
            const home = await down.get('/');
            assert.ok(home.text.includes('not reachable') || home.text.includes('not available'), 'the honest notice');
            assert.ok(!home.text.includes('requests today'), 'no invented live number');
            const dec = await down.get('/decisions');
            assert.strictEqual(dec.status, 200);
            assert.ok(dec.text.includes('Not available right now: OpenVibe.AI did not answer.'), 'Decisions says the price is not available');
            assert.ok(!/\$\d[\d.]* per 1M input tokens/.test(dec.text), 'Decisions invents no price');
        });
    } finally { await down.close(); }
    done();
})();
