'use strict';
// The public pages the agent layer serves as Markdown twins (openvibe-shared/agent-layer). Each twin is the page's
// own render through the same views and layout the HTML routes use, always signed out: a chat, a try box and the
// 18+ confirmation never appear in a twin.
const views = require('./views/exchange');
const companionViews = require('./views/companions');
const arenaViews = require('./views/arena');
const { CATEGORIES } = require('./arena/category');
const { ARENA_KIND } = require('./bench');
const { raw } = require('./render/html');
const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const { renderPage } = require('./render/layout');
const { homeJsonLd } = require('./http/discovery');

const HOME_DESCRIPTION = 'Every AI model, one account: live AI API prices per million tokens, measured speed and uptime, one OpenAI-compatible endpoint. Free daily allowance.';

function createAgentPages(ctx) {
    const { config, ai, bench, history, characters } = ctx;
    const page = (path, o) => ({ html: renderPage({ viewer: { kind: 'anonymous' }, config, path, agentLayer: true, ...o }), title: o.title });

    async function home(path) {
        const [catalog, usage] = await Promise.all([ai.catalog(), ai.usage(30)]);
        return page(path, {
            index: true, title: null, description: HOME_DESCRIPTION, jsonLd: homeJsonLd(config),
            body: raw(views.home({ catalog, usage, viewer: { kind: 'anonymous' } })),
        });
    }

    async function renderPublicPage(rawPath, { query } = {}) {
        const p = String(rawPath || '/').replace(/\/+$/, '') || '/';
        const q = query instanceof URLSearchParams ? query : new URLSearchParams();
        if (p === '/') return home('/');
        if (p === '/models') {
            const [catalog, directory] = await Promise.all([ai.catalog(), ai.directory?.() || { models: [] }]);
            return page(p, { index: true, title: 'AI Models & LLM Prices', description: 'Compare every AI model and LLM API price per million tokens: live offers, measured speed, uptime, context length and data policy.', body: raw(views.modelsPage({ catalog, q: q.get('q') || '', family: q.get('family') || '', sort: q.get('sort') || '' })
                + require('./model-directory').directoryList(directory.models || [], Object.fromEntries(q), (catalog.models || []).map(m => m.slug))) });
        }
        if (p.startsWith('/models/')) {
            const id = decodeURIComponent(p.slice('/models/'.length)).toLowerCase();
            const directory = await ai.directory?.();
            const model = (directory?.models || []).find(m => m.id.toLowerCase() === id);
            if (model) return page(p, { index: true, title: model.name, description: `${model.name}: AI model status, limits, dated API prices and sources.`,
                body: raw(require('./model-directory').directoryDetail(model)) });
        }
        const m = p.match(/^\/m\/([A-Za-z0-9._~-]{1,80})\/([A-Za-z0-9._~:-]{1,120})$/);
        if (m) {
            const catalog = await ai.catalog();
            const model = (catalog.models || []).find((x) => x.slug === `${m[1].toLowerCase()}/${m[2].toLowerCase()}`);
            if (!model) return null;
            return page(p, { index: true, title: model.name, description: `${model.name}: live API price per million tokens, measured speed, uptime and data policy across ${model.offers.length} offers.`, body: raw(views.modelPage({ model, viewer: { kind: 'anonymous' }, adult: false })) });
        }
        if (p === '/api') {
            const [catalog, usage] = await Promise.all([ai.catalog(), ai.usage(30)]);
            return page(p, { index: true, title: 'OpenAI-Compatible AI API', description: 'One OpenAI- and Anthropic-compatible API endpoint for every AI model: one key, model ids, live prices per million tokens and usage.', body: raw(views.apiPage({ catalog, usage })) });
        }
        if (p === '/start') {
            const catalog = await ai.catalog();
            return page(p, { index: true, title: 'AI API Quickstart: One Key', description: 'Start with one key and one OpenAI-compatible endpoint; every answer says which model ran and why. A small free daily allowance comes with an account.', body: raw(views.startPage({ catalog })) });
        }
        if (p === '/why') {
            const catalog = await ai.catalog();
            return page(p, { index: true, title: 'Why the Router Picked This AI Model', description: 'Why the router chose the model that answered: the objective, the candidates, their estimated cost and latency, and the reason each was passed over.', body: raw(views.whyPage({ catalog, viewer: { kind: 'anonymous' } })) });
        }
        if (p === '/faq') {
            return page(p, { index: true, title: 'AI API FAQ: Prices, Keys, Privacy', description: 'The questions developers ask about OpenVibe.Exchange: the OpenAI-compatible endpoint, SDKs, keys, per-token prices, privacy, the uncensored tier and the move from ai.openvibe.services.', body: raw(views.faqPage()) });
        }
        if (p === '/sell') {
            const [catalog, usage] = await Promise.all([ai.catalog(), ai.usage(30)]);
            return page(p, { index: true, title: 'Sell GPU Compute for Credits', description: 'Sell GPU compute: turn a GPU or a spare machine into credits with OpenVibe Link — offer models, hours, concurrency and a price. What is not sold here, said plainly.', body: raw(views.sellPage({ catalog, usage })) });
        }
        if (p === '/uncensored') {
            const catalog = await ai.catalog();
            return page(p, { index: true, title: 'Uncensored & abliterated AI models (18+)', description: 'Uncensored and abliterated LLMs (also spelled “obliterated”) that don’t over-refuse, through one OpenAI-compatible API, for adults who opt in. The floor still applies: no minors, no non-consensual content, no mass harm.', body: raw(views.uncensoredPage({ catalog, adult: false, signedIn: false })) });
        }
        if (p === '/ai') {
            const [catalog, usage] = await Promise.all([ai.catalog(), ai.usage(30)]);
            return page(p, { index: true, title: 'AI in Every OpenVibe Product', description: 'Which OpenVibe products use which AI models through the same router, and what each costs a day.', body: raw(views.aiPage({ catalog, usage })) });
        }
        if (p === '/rankings') {
            const [catalog, usage, board] = await Promise.all([
                ai.catalog(), ai.usage(30), bench.board({ kind: ARENA_KIND, category: 'all' }),
            ]);
            return page(p, {
                index: true, title: 'AI Model Rankings & Prices',
                description: 'AI model rankings by task category from blind Arena votes, beside each model’s price per million tokens, measured speed and uptime.',
                body: raw(arenaViews.rankingsPage({ catalog, usage, board, category: 'all', sort: '', categories: ['all', ...CATEGORIES] })),
            });
        }
        if (p === '/status') {
            const [catalog, usage, changes] = await Promise.all([
                ai.catalog(), ai.usage(30),
                history ? history.changes().catch(() => null) : Promise.resolve(null),
            ]);
            return page(p, { index: true, title: 'AI Model Uptime & Status', description: 'Live uptime per AI model offer, the model changelog and incidents on OpenVibe.Exchange.', body: raw(views.statusPage({ catalog, usage, changes })) });
        }
        if (p === '/companions') {
            // The public gallery, always the signed-out view: no "Your characters", no adult cards.
            const [gallery, tagList] = await Promise.all([
                characters.gallery({ sort: 'new', q: '', tags: [], limit: 48, allowAdult: false }),
                characters.allTags(24),
            ]);
            return page(p, {
                index: true, title: 'AI Character Cards You Can Chat With',
                description: 'AI character cards you can chat with: bring a card in as Character Card V2 or V3, talk to it on OpenVibe.Exchange, and take it with you again.',
                body: raw(companionViews.galleryPage({
                    items: gallery.items, total: gallery.total, q: '', tags: [], sort: 'new', tagList,
                    viewer: { kind: 'anonymous' }, adult: false, mine: [], defaults: '',
                })),
            });
        }
        // Search, measured: the same page /search/accuracy draws, from the latest run on disk.
        if (p === '/search/accuracy') {
            const run = require('./search-accuracy').latest();
            if (!run) return null;
            return page(p, { index: true, title: 'How accurate is search?', description: `Exchange search measured on ${run.questions.length} SimpleQA questions at each depth (${run.measured}).`,
                body: raw(require('./views/search-accuracy').accuracyPage(run)) });
        }
        if (p === '/privacy/keys') {
            // Signed out, /privacy/keys only sends a person to sign in; the twin says that and nothing of an
            // account, a credential or a key.
            return page(p, {
                index: false, title: 'Your keys and accounts',
                description: 'Sign in to manage your own provider keys and supported browser session cookies.',
                body: raw('<div class="ex-wrap ex-narrow"><header class="ex-companions-head"><h1>Your keys and accounts</h1><p class="ex-lede">Sign in to manage your own provider keys and supported browser session cookies.</p><p class="ex-head-actions"><a class="ovk-btn ovk-btn--primary" href="/auth/login?next=%2Fprivacy%2Fkeys">Sign in with OpenVibe</a></p></header></div>'),
            });
        }
        // Every other page llms.txt and the sitemap name (http/discovery.js PUBLIC_PAGES) answers with what that list says
        // of it and the page's own address, not a 404: an agent following llms.txt to /code.md, /compute.md or
        // /decisions.md found nothing (11-28, tools/llms-check.js). A page with a full twin above keeps it.
        const listed = require('./http/discovery').PUBLIC_PAGES.find((x) => x.path === p);
        if (listed && listed.title) {
            const href = `${String(config.baseUrl || 'https://openvibe.exchange').replace(/\/+$/, '')}${p}`;
            return page(p, { index: true, title: listed.title, description: listed.text || listed.title,
                body: raw(`<div class="ex-wrap ex-narrow"><h1>${escapeHtml(listed.title)}</h1><p>${escapeHtml(listed.text || '')}</p><p><a href="${escapeHtml(href)}">Open ${escapeHtml(listed.title)} on OpenVibe.Exchange</a></p></div>`) });
        }
        return null;
    }

    return { renderPublicPage };
}

module.exports = { createAgentPages };
