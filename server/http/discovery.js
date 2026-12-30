'use strict';

/**
 * Crawl artifacts for openvibe.exchange: robots.txt, sitemap.xml, llms.txt and llms-full.txt. The public pages and
 * every model page are for search engines and AI crawlers; a chat, the sign-in, the internal route and the retired
 * v1 paths are not.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');
const seo = require('openvibe-shared/seo');
const cache = require('openvibe-shared/cache-policy');
const { asyncRouter } = require('./router');
const firstCall = require('../views/first-call');

const SITE_NAME = 'OpenVibe.Exchange';
const DESCRIPTION = 'Every AI model, one account: live AI API prices per million tokens, measured speed and uptime, one OpenAI-compatible endpoint, chat side by side.';
const DISALLOW = ['/auth/', '/api/', '/internal', '/metrics', '/chat', '/listings', '/submit', '/sandbox', '/installs', '/offers'];

const PUBLIC_PAGES = [
    { path: '/', changefreq: 'daily', priority: 1.0, title: 'OpenVibe.Exchange home', text: 'Every AI model, one account: live AI API prices per million tokens, measured speed and uptime, chat side by side, and one OpenAI-compatible endpoint.' },
    { path: '/models', changefreq: 'daily', priority: 0.9, title: 'AI models & LLM prices', text: 'Compare every AI model with every offer that serves it: LLM API price in, out and cached per million tokens, measured p50 and p95 speed, uptime and data policy.' },
    { path: '/pricing', changefreq: 'weekly', priority: 0.8, title: 'AI API pricing, per token', text: 'What a call costs before you make it: your own key at 0%, managed models at their listed price per million tokens, your own GPU endpoint by the hour, search per 1,000.' },
    { path: '/api/', changefreq: 'weekly', priority: 0.7, title: 'OpenAI-compatible AI API', text: 'One OpenAI- and Anthropic-compatible API endpoint for every AI model: one key, model ids, live prices and aggregate usage.' },
    { path: '/search/lists', changefreq: 'monthly', priority: 0.6, title: 'Lists', text: 'Find a list on the web: companies, people, papers or places, each checked against your conditions with its sources, the columns you ask for filled in, as CSV; from code at /v1/search/lists.' },
    { path: '/search/accuracy', changefreq: 'monthly', priority: 0.6, title: 'How accurate is search?', text: 'Exchange search measured on SimpleQA questions at each depth: how often the sourced answer is right, the typical time and cost; the data as JSON at /search/accuracy.json.' },
    { path: '/compute', changefreq: 'weekly', priority: 0.7, title: 'GPU & computer prices per hour', text: 'What an hour of a GPU or a computer costs at each provider: the reviewed tariff with its source, checked and review dates, as JSON at /api/compute/prices.' },
    { path: '/start', changefreq: 'weekly', priority: 0.8, title: 'AI API quickstart: one key', text: 'One key and one OpenAI-compatible endpoint: the OpenAI and Anthropic SDK samples, four steps to a first answer (a small free daily allowance comes with an account), OpenVibe.AI’s six operations, and the sandbox and production limits.' },
    { path: '/why', changefreq: 'weekly', priority: 0.7, title: 'Why the router picked this AI model', text: 'Every answer carries its receipt: what the router optimised, the offer that answered, every other candidate’s cost and latency, and why each was passed over.' },
    { path: '/faq', changefreq: 'weekly', priority: 0.6, title: 'AI API FAQ: prices, keys, privacy', text: 'The questions developers ask: the OpenAI-compatible endpoint, SDKs, keys, per-token prices, privacy, the uncensored tier, selling compute, and the move of OpenVibe.AI’s public pages here.' },
    { path: '/own', changefreq: 'weekly', priority: 0.6, title: 'Your own endpoint', text: 'A private GPU for one model or your own Hugging Face weights; only you reach it, it scales to zero when idle, and your Balance pays for the seconds it runs.' },
    { path: '/uncensored', changefreq: 'weekly', priority: 0.6, title: 'Uncensored & abliterated models (18+)', text: 'Uncensored and abliterated LLMs that don’t over-refuse, through one OpenAI-compatible API, for adults who opt in, with the floor: no minors, no non-consensual content, no mass harm.' },
    { path: '/rankings', changefreq: 'daily', priority: 0.8, title: 'AI model rankings by task & price', text: 'Model rankings by task category from blind Arena votes, beside each model’s price per million, measured speed and uptime.' },
    { path: '/code', changefreq: 'daily', priority: 0.8, title: 'GitHub trending repositories', text: 'GitHub repositories trending today, new and hot by stars gained, plus a deep repository search: read through OpenVibe.Sources.' },
    { path: '/decisions', changefreq: 'weekly', priority: 0.7, title: 'AI decisions API: yes/no answers', text: 'Yes/no, one-of-a-list and rubric questions about one input — text, pictures, audio, video or a PDF by link — answered in one call with calibrated probabilities, or the router’s cheapest structured model with calibrated: false.' },
    { path: '/creations', changefreq: 'weekly', priority: 0.7, title: 'What AI can make', text: 'Every thing OpenVibe.AI can make: its type, what you need first, where the result lands, and whether it has been verified.' },
    { path: '/status', changefreq: 'hourly', priority: 0.5, title: 'AI model uptime & status', text: 'Uptime per offer, the model changelog, and incidents.' },
];

function dayOf(ts) {
    const m = String(ts == null ? '' : ts).match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
}
function siteUpdated() {
    try { return dayOf(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'STATUS.json'), 'utf8')).updated); } catch { return null; }
}

function homeJsonLd(config) {
    const site = String(config.baseUrl).replace(/\/+$/, '');
    return [
        seo.jsonLd.website({ name: SITE_NAME, url: site, description: DESCRIPTION, searchUrl: `${site}/models?q={q}` }),
        { ...seo.jsonLd.softwareApp({ name: SITE_NAME, url: site, description: DESCRIPTION, category: 'BusinessApplication', keywords: 'ai models, LLM API pricing, cheap LLM API, pay per token, OpenAI-compatible API, Anthropic API, AI model marketplace, deepseek, qwen, kimi, glm, minimax, openrouter alternative, chat, uncensored API' }),
          // Site-wide, so only what holds for every offer: prepaid capacity has no per-token price, a provider may not
          // price cached tokens, and an offer nobody has called yet has no speed or uptime (it says so).
          featureList: ['Every AI model through one account and one API key', 'Live price per million tokens for every offer that has one: in, out, and cached where the provider prices it', 'Speed and uptime measured from real requests; an offer not measured yet says so', 'One OpenAI- and Anthropic-compatible endpoint', 'Chat with one model or up to three side by side', 'A small free daily allowance with an account', 'Your own provider key at the provider price — OpenVibe adds 0%', 'Uncensored and abliterated models for adults who opt in'] },
        seo.jsonLd.webPage({ name: SITE_NAME, url: `${site}/`, description: DESCRIPTION, siteUrl: site }),
    ];
}

/**
 * What one model's live offers really carry, for its structured data and descriptions: a price per million tokens, a
 * measured speed and an uptime are named only for the offers that have one, with their count when not every offer does.
 * Prepaid capacity has no price (`free: true`, `price: null`) and an offer with no traffic yet has no measurement.
 */
function modelClaims(model) {
    const offers = Array.isArray(model && model.offers) ? model.offers : [];
    const n = offers.length;
    const num = (v) => v != null && v !== '' && Number.isFinite(Number(v));
    const priced = offers.filter((o) => o && o.price && num(o.price.in) && num(o.price.out));
    const cached = priced.filter((o) => num(o.price.cached)).length;
    const timed = offers.filter((o) => o && o.speed && num(o.speed.p50_ms)).length;
    const up = offers.filter((o) => o && num(o.uptime)).length;
    const scope = (k) => (k === n ? 'every offer' : `${k} of ${n} offers`);
    const said = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
    const featureList = [
        priced.length ? `Live price per million tokens (in${cached === priced.length ? ', out and cached' : ' and out'}) for ${scope(priced.length)}` : null,
        timed ? `Speed measured from real requests for ${scope(timed)}` : null,
        up ? `Uptime measured from real requests for ${scope(up)}` : null,
        'One OpenAI-compatible endpoint with this exact model id',
    ].filter(Boolean);
    const has = [[priced.length, 'price'], [timed, 'speed'], [up, 'uptime']].filter(([k]) => k > 0)
        .map(([k, w]) => (k === n ? w : `${w} on ${k}`));
    const offersSaid = `${n} live offer${n === 1 ? '' : 's'}`;
    const metaHas = [priced.length ? 'live API price per million tokens' : null, timed ? 'measured speed' : null, up ? 'uptime' : null, 'data policy'].filter(Boolean);
    return {
        featureList,
        // The WebPage line: "3 live offers with price, speed on 2 and uptime on 2."
        page: `${model.name}: ${offersSaid}${has.length ? ` with ${said(has)}` : ''}.`,
        app: `${model.name}: context, model limits${priced.length ? ', live price per million tokens' : ''} and available providers.`,
        meta: `${model.name}: ${said(metaHas)} across ${offersSaid}.`,
    };
}

/** BreadcrumbList JSON-LD for a public listing or model page: Home, then the crumb for the page itself. */
function breadcrumbs(config, items) {
    const site = String(config.baseUrl).replace(/\/+$/, '');
    return seo.jsonLd.breadcrumbs([
        { name: 'Home', url: `${site}/` },
        ...items.map((it) => ({ name: it.name, url: `${site}${it.path}` })),
    ]);
}

function publicPages() { return PUBLIC_PAGES; }

function createDiscoveryRoutes(ctx) {
    const { config, ai } = ctx;
    const r = asyncRouter();
    const site = String(config.baseUrl).replace(/\/+$/, '');
    const abs = (p) => `${site}${p}`;
    const TEXT = cache.htmlHeaders({ maxAge: 3600 });
    const pages = publicPages();

    /**
     * The public character pages. Only cards that are public and rated for everyone: an 18+ card never
     * reaches a sitemap, llms.txt or any other public list.
     */
    async function characterPages() {
        if (!ctx.characters) return [];
        try {
            const gallery = await ctx.characters.gallery({ sort: 'new', limit: 500, allowAdult: false });
            return gallery.items.map((c) => ({
                path: '/c/' + encodeURIComponent(c.handle) + '/' + encodeURIComponent(c.slug),
                title: c.name,
                text: String(c.description || c.name).slice(0, 160),
                changefreq: 'weekly',
                priority: 0.5,
            }));
        } catch (e) { return []; }
    }

    const stampOf = (...values) => {
        for (const value of values) {
            if (value == null || value === '') continue;
            const t = Date.parse(String(value));
            if (Number.isFinite(t)) return new Date(t).toISOString();
        }
        return null;
    };
    async function modelPages() {
        const [catalog, directory] = await Promise.all([ai.catalog(), ai.directory?.() || { models: [] }]);
        const active = new Set((catalog.models || []).map(m => m.slug));
        const listed = new Map((directory.models || []).map(m => [String(m.id || '').toLowerCase(), m]));
        // Per-model dates only: a catalog refresh time is not a model's publication time, and undated models stay
        // undated (items without dates sort after dated ones; a generated_at-only refresh must not churn the feed).
        return [...(catalog.models || []).slice(0, 5000).map((m) => {
            const d = listed.get(String(m.slug || '').toLowerCase()) || {};
            const offerUpdated = (m.offers || []).map(o => o.updated_at).filter(Boolean).sort().pop();
            // The lists agents read count the offers that answer now; a model whose every offer is down says so.
            const up = (m.offers || []).filter(o => o && o.status !== 'down').length;
            const at = stampOf(d.first_seen_at, d.updated_at, m.updated_at, m.last_seen_at, offerUpdated, d.price?.checked_at, m.price?.checked_at);
            return {
                id: m.slug,
                path: `/m/${m.slug.split('/').map(encodeURIComponent).join('/')}`,
                title: m.name,
                text: `${m.family} · ${up ? `${up} offer${up === 1 ? '' : 's'}` : 'unavailable now'}${m.uncensored ? ' · 18+' : ''}`,
                ...(at ? { at } : {}),
                changefreq: 'daily', priority: 0.7,
            };
        }), ...(directory.models || []).filter(m => !active.has(m.id)).slice(0, 5000).map(m => {
            const at = stampOf(m.first_seen_at, m.updated_at, m.retired_at, m.price?.checked_at);
            return {
                id: m.id,
                path: require('../model-directory').href(m.id), title: m.name,
                text: `${m.provider_name || m.provider} · ${m.status} · ${m.context_window || 'unknown'} context`,
                ...(at ? { at } : {}),
                changefreq: m.status === 'retired' ? 'monthly' : 'daily', priority: 0.5,
            };
        })];
    }

    // The model listing as RSS and Atom (openvibe-shared/seo.feedXml): every public model, newest first, with the
    // same paths and wording the sitemap and llms.txt use. An AI outage leaves an honest empty feed, never a 500.
    const modelFeedItems = async (format) => {
        let rows = [];
        try { rows = await modelPages(); } catch (e) { rows = []; }
        const sorted = rows.filter((r) => r && r.id && r.path && r.title)
            .sort((a, b) => {
                if (a.at && b.at) return b.at.localeCompare(a.at) || String(a.path).localeCompare(String(b.path));
                if (a.at) return -1;
                if (b.at) return 1;
                return String(a.path).localeCompare(String(b.path));
            });
        // Atom requires <updated> on every entry, so undated models stay in RSS only (unless they gain a stable date).
        const selected = (format === 'atom' ? sorted.filter((r) => r.at) : sorted).slice(0, 100);
        return selected.map((r) => ({
            title: String(r.title).slice(0, 160),
            link: abs(r.path),
            guid: `urn:openvibe.exchange:model:${r.id}`,
            description: String(r.text || r.title).replace(/\s+/g, ' ').trim().slice(0, 500),
            ...(r.at ? { published: r.at, updated: r.at } : {}),
        }));
    };
    const sendModelFeed = async (req, res, format) => {
        const items = await modelFeedItems(format);
        const updated = items.map(it => it.updated || it.published).filter(Boolean).sort().pop() || siteUpdated() || undefined;
        const xml = seo.feedXml({
            title: 'OpenVibe.Exchange: AI models and prices',
            link: abs('/models'),
            description: 'Models on OpenVibe.Exchange, newest first, with their live offers, prices, speed and uptime.',
            language: 'en',
            publisher: { name: SITE_NAME, url: `${site}/` },
            ...(updated ? { updated } : {}),
            selfUrl: abs(format === 'rss' ? '/feed.xml' : '/feed.atom'),
            items,
        }, { format });
        const etag = `"${crypto.createHash('sha256').update(xml).digest('hex').slice(0, 32)}"`;
        res.type(format === 'rss' ? 'application/rss+xml' : 'application/atom+xml')
            .set('Cache-Control', 'public, max-age=300').set('ETag', etag);
        const inm = req.headers['if-none-match'];
        if (inm && String(inm).split(',').some(t => t.trim() === etag || t.trim() === `W/${etag}`)) return res.status(304).end();
        return res.send(xml);
    };

    r.get('/robots.txt', (_req, res) => {
        res.type('text/plain').set('Cache-Control', TEXT).send(
            '# openvibe.exchange: the models and their prices are for search and AI crawlers; a chat, sign-in and the retired v1 paths are not.\n'
            // OpenVibe's own fetcher (OpenVibe.Sources, for News's wire: plan §AB.37) reads the public models list, and
            // only that of the API; it keeps every other rule below.
            + 'User-agent: OpenVibeSources\nUser-agent: OpenVibeBot\nAllow: /api/v1/models\n' + DISALLOW.map((d) => `Disallow: ${d}\n`).join('') + '\n'
            + seo.robotsTxt({ sitemaps: [abs('/sitemap.xml')], disallow: DISALLOW })
            + `# Agent manifest: ${abs('/.well-known/agent.json')}\n`);
    });

    r.get('/llms.txt', async (_req, res) => {
        let models = [];
        let characters = [];
        try { models = await modelPages(); } catch (e) { models = []; }
        try { characters = await characterPages(); } catch (e) { characters = []; }
        // The first steps, in order (views/first-call.js): the list, which needs no key; a key; then a first call on the
        // model AI's live list marks free now, so it answers 200, not 402. None free, or the list not read: said so.
        const list = await firstCall.freeListOf(ai);
        const free = firstCall.freeModel(list);
        const steps = `First, the list of models, no key needed: ${firstCall.LIST_CURL} ${firstCall.LIST_SENTENCE} Then make a key at ${abs('/dashboard/keys')}. `
            + (free ? `The first call to make with a key: model ${free}. ${firstCall.freeSentence(free)} ` : `${firstCall.noFreeSentence(list)} `);
        res.type('text/plain').set('Cache-Control', TEXT).send(seo.llmsTxt({
            name: SITE_NAME,
            summary: DESCRIPTION,
            details: `Prices are read live from OpenVibe.AI and are the offer's own, per million tokens. The API is OpenAI-compatible at https://api.openvibe.exchange/v1/chat/completions and Anthropic-compatible at /v1/messages. ${steps}${firstCall.OTHERS_SENTENCE} ${firstCall.FIND_SENTENCE} ` + 'A small free daily allowance comes with an account. GitHub repositories are read through OpenVibe.Sources and served at /api/v1/code/repos and /api/v1/code/search; nothing is invented when the source is behind. Decisions answers closed-set questions about one input at https://ai.openvibe.services/api/v1/decisions.',
            markdown: true,
            base: site,
            sections: [
                { title: 'Start here', links: [
                    { title: 'OpenVibe.Exchange', url: abs('/'), note: 'every model, one account' },
                    { title: 'Models', url: abs('/models'), note: 'every AI model with its live LLM price per million tokens, measured speed and uptime' },
                    { title: 'Pricing', url: abs('/pricing'), note: 'AI API pricing before you call: your own key at the provider price (OpenVibe adds 0%), managed models per million tokens, GPU endpoints by the hour' },
                    { title: 'Chat with models side by side (OpenVibe.Chat Vibe)', url: 'https://openvibe.chat/vibe', note: 'talk to any model on this site, or two side by side in one chat' },
                    { title: 'Rankings', url: abs('/rankings'), note: 'blind Arena votes by task, beside price and speed' },
                    { title: 'Code', url: abs('/code'), note: 'GitHub trending, hot and new repositories, and a deep search' },
                    { title: 'Decisions', url: abs('/decisions'), note: 'yes/no, choice and rubric answers about one input' },
                    { title: 'What AI can make', url: abs('/creations'), note: 'the live creation catalogue: type, what it needs, where it lands, and proof' },
                    { title: 'The API', url: abs('/api/') },
                    { title: 'Compute prices', url: abs('/compute'), note: 'GPUs and computers per hour; JSON at /api/compute/prices' },
                    { title: 'Search API', url: abs('/api#search'), note: 'one search across many engines, page contents, research runs with cited reports, lists checked against conditions, monitors and batches; one key' },
                    { title: 'Search accuracy', url: abs('/search/accuracy'), note: 'SimpleQA questions at each depth: right answers, time and cost; JSON at /search/accuracy.json' },
                    { title: 'Code repositories API', url: abs('/api/v1/code/repos?list=week'), note: 'cached GitHub rankings from Sources; search at /api/v1/code/search?q=stars:>500' },
                    { title: 'Start building', url: abs('/start') },
                    { title: 'Why this model', url: abs('/why') },
                    { title: 'Questions', url: abs('/faq') },
                    { title: 'Sell your compute (OpenVibe Link)', url: 'https://openvibe.link/' },
                    { title: 'Uncensored & abliterated models (18+)', url: abs('/uncensored') },
                    // /ai moved to OpenVibe.Report (app.js answers 301): the link names the owner, not the retired local twin.
                    { title: 'AI in OpenVibe (OpenVibe.Report)', url: 'https://openvibe.report/ai/exchange', note: 'which OpenVibe products use which AI models, and what each costs a day' },
                ] },
                { title: 'Characters', links: [{ title: 'The gallery', url: abs('/companions'), note: 'character cards' }, ...characters.slice(0, 40).map((c) => ({ title: c.title, url: abs(c.path), note: c.text }))] },
                { title: 'Models', links: models.slice(0, 60).map((m) => ({ title: m.title, url: abs(m.path), note: m.text })) },
            ],
            optional: [
                { title: 'Feeds', url: abs('/feed.xml'), note: `RSS, and Atom at ${abs('/feed.atom')}` },
                { title: 'Sitemap', url: abs('/sitemap.xml') },
                { title: 'Full text for language models', url: abs('/llms-full.txt') },
                { title: 'Release metadata (JSON)', url: abs('/release.json') },
                { title: 'AI router API', url: 'https://ai.openvibe.services', note: 'the API and run receipts' },
                { title: 'OpenVibe Services — API docs, SDK and developer platform', url: 'https://openvibe.services', note: 'the building blocks every OpenVibe product runs on: one console, one account, one SDK' },
                { title: 'Your keys and accounts', url: abs('/privacy/keys'), note: 'manage your own provider keys and supported browser session cookies' },
                { title: 'OpenVibe Link', url: 'https://openvibe.link', note: 'offer a GPU or a spare machine to the network and earn credits' },
                { title: 'OpenVibe.Compare — GPU and computer prices per hour', url: 'https://openvibe.compare', note: 'compare compute prices across providers beside the reviewed tariff at /compute' },
            ],
        }));
    });

    r.get('/llms-full.txt', async (_req, res) => {
        let modelPageRows = [];
        let characterRows = [];
        try { modelPageRows = await modelPages(); } catch (e) { modelPageRows = []; }
        try { characterRows = await characterPages(); } catch (e) { characterRows = []; }
        res.type('text/plain').set('Cache-Control', TEXT).send(seo.llmsFull({
            site: SITE_NAME,
            summary: 'Every public page of OpenVibe.Exchange: the home, the models, pricing, the API, the uncensored tier and the rankings.',
            base: site,
            maxBytes: 512 * 1024,
            sections: [{ title: 'Pages', pages: [...pages, ...modelPageRows, ...characterRows].map((p) => ({ url: p.path, title: p.title, text: p.text })) }],
        }));
    });

    r.get('/sitemap.xml', async (_req, res) => {
        const lastmod = siteUpdated();
        let rows = [];
        let characters = [];
        try { rows = await modelPages(); } catch (e) { rows = []; }
        try { characters = await characterPages(); } catch (e) { characters = []; }
        const urls = [
            ...pages.map((e) => ({ loc: abs(e.path), ...(lastmod ? { lastmod } : {}), changefreq: e.changefreq, priority: e.priority })),
            ...rows.map((e) => ({ loc: abs(e.path), ...(lastmod ? { lastmod } : {}), changefreq: e.changefreq, priority: e.priority })),
            ...characters.map((e) => ({ loc: abs(e.path), ...(lastmod ? { lastmod } : {}), changefreq: e.changefreq, priority: e.priority })),
        ];
        res.type('application/xml').set('Cache-Control', TEXT).send(seo.sitemapXml(urls));
    });

    r.get('/feed.xml', (req, res) => sendModelFeed(req, res, 'rss'));
    r.get('/feed.atom', (req, res) => sendModelFeed(req, res, 'atom'));

    return r;
}

module.exports = { modelClaims, createDiscoveryRoutes, homeJsonLd, breadcrumbs, publicPages, DESCRIPTION, SITE_NAME, PUBLIC_PAGES };
