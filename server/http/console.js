'use strict';

const express = require('express');
const { raw } = require('../render/html');
const { send, asset } = require('../render/layout');
const { consolePage, consoleNav } = require('../views/console');
const { defaultsPage } = require('../views/task-defaults');
const { imagesPage } = require('../views/console-images');
const { creditsPage } = require('../views/console-credits');
const abuseView = require('../views/console-abuse');
const { createConsoleNames } = require('../console-names');
const { MODELS_PAGE } = require('../views/console-ai');

const READS = Object.freeze({
    supply: '/api/v1/admin/console/supply',
    setup: '/api/v1/setup',
    'gpu-policy': '/api/v1/admin/console/gpu-policy',
    overview: '/api/v1/admin/console/overview', providers: '/api/v1/admin/console/providers', models: '/api/v1/admin/console/models', routes: '/api/v1/routes',
    templates: '/api/v1/templates', workflows: '/api/v1/workflows', runs: '/api/v1/admin/console/runs', quotas: '/api/v1/admin/console/quotas',
    usage: '/api/v1/admin/console/usage', cache: '/api/v1/admin/console/cache', audit: '/api/v1/admin/console/audit',
    gpus: '/api/v1/admin/console/gpus', pricebook: '/api/v1/admin/console/pricebook', exchange: '/api/v1/admin/console/exchange',
    abuse: '/api/v1/admin/console/abuse', glossary: '/api/v1/admin/console/glossary',
    sync: '/api/v1/admin/console/sync', orders: '/api/v1/admin/console/orders',
    'local-model': '/api/v1/admin/console/local-model',
});
// AI answers these only to Exchange naming the owner it verified (OpenVibe.AI #1039: every caller's local model budget
// is the owner's to see). Every path that reads one passes the owner along: the page and its JSON (/console/data/…).
const OWNER_READS = new Set(['local-model']);
const readAs = (section, req) => (OWNER_READS.has(section) ? { subject: req.viewer.subject, role: req.viewer.role } : {});

/** fetchImpl reads Network (the Usage section's names); no config.networkUrl, no reads. */
function createConsoleRoutes({ config, ai, fetchImpl = globalThis.fetch, log = console }) {
    const r = express.Router();
    const names = createConsoleNames({ config, fetchImpl, log });
    r.use(express.urlencoded({ extended: false, limit: '32kb' }));
    const isOwner = (req) => Boolean(req.viewer && req.viewer.kind === 'user' && req.viewer.subject && req.viewer.role === 'owner');
    // Providers, Models and the Price book are designed sections (views/console-ai.js): their stylesheet and the
    // makers' marks come with them.
    // Runs and Usage (views/console-runs.js, console-usage.js) are styled there too; the sheet is content-hashed.
    const DESIGNED_HEAD = raw(`<link rel="stylesheet" href="${asset('css/console-ai.css')}"><style>${require('../views/console-ai').CSS}</style>`);
    const page = (req, res, section, data, error = null, status = 200, extra = {}) => send(res, status, {
        viewer: req.viewer, config, path: req.originalUrl, index: false, title: 'AI operator console',
        head: ['providers', 'models', 'pricebook', 'supply', 'setup', 'runs', 'usage', 'local-model'].includes(section) ? DESIGNED_HEAD : undefined,
        body: raw(consolePage({ section, data, error, viewerSubject: req.viewer && req.viewer.subject, ...extra })),
    });
    // The Abuse page's review queue (AI's abuse-review read). A read that fails is null, which the page says, never an
    // empty queue.
    const abuseReview = async (query = '') => { try { return await ai.adminRequest(`/api/v1/admin/console/abuse-review${query}`); } catch { return null; } };
    const caseIn = (review, id) => (review && Array.isArray(review.cases) ? review.cases.find((c) => c && String(c.id) === id) : null) || null;
    // After a disposition (?reviewed=<id>&as=<status>) the notice comes from the case as AI holds it now, not from the
    // link. AI's queue is open cases first, 100 at a time, so a case just reviewed can sit past the first page: then it
    // is looked up among the cases of the disposition asked for.
    const reviewedNotice = async (req, review) => {
        const id = String(req.query.reviewed || '');
        if (!/^[1-9][0-9]{0,15}$/.test(id)) return null;
        const as = String(req.query.as || '');
        let c = caseIn(review, id);
        if (!c && review && abuseView.STATUSES.includes(as)) c = caseIn(await abuseReview(`?status=${as}&limit=500`), id);
        return c && c.status !== 'open' && (!as || c.status === as) ? { kind: 'ok', text: `Case marked ${c.status}.` } : null;
    };
    // Signed out, a page of the console sends the person to sign in and back here (11-14, the owner: the admin guide's
    // "Open Providers on Exchange" answered a bare "Not Found" to a phone that had not signed in to Exchange yet). A
    // signed-in person who is not the owner gets a page that says so; anything but a page read stays a plain refusal.
    r.use((req, res, next) => {
        if (isOwner(req)) return next();
        const signedIn = req.viewer?.kind === 'user';
        if (req.method !== 'GET') return res.sendStatus(signedIn ? 403 : 404);
        if (!signedIn) return res.redirect(303, `/auth/login?next=${encodeURIComponent(req.originalUrl)}`);
        return send(res, 403, { viewer: req.viewer, config, path: req.originalUrl, index: false, title: 'AI operator console',
            body: raw('<div class="ex-wrap ex-narrow"><h1>The console is the owner\'s</h1><p class="ex-lede">You are signed in, but only the owner of this OpenVibe opens the AI operator console. Models, prices and your own keys are on <a href="/models">Models</a> and <a href="/dashboard/keys">Your keys</a>.</p></div>') });
    });
    // The owner's AI defaults: one row per task, the model inline, and the fallback order. Posting one task's form
    // saves only that task, and AI resolves it within a minute.
    const DEFAULTS_HEAD = raw(`<link rel="stylesheet" href="${asset('css/task-defaults.css')}"><script src="/js/task-defaults.js" defer></script>`);
    // Owner defaults are OpenVibe supply only, so each picker lists the network's offers for the task's kind: the
    // chat (or code, vision) models, and for an image task its image models too. A failed read leaves that task's
    // pickers empty rather than the page; the saved values still render from the defaults.
    const networkModels = async (task, token) => {
        try {
            const view = await ai.meRequest(token, `/api/v1/choices?task=${encodeURIComponent(task.name)}`);
            const list = ((view.options && view.options.openvibe) || []).filter((m) => !m.adult);
            const models = list.map(({ model, source, name, price_estimate_usd }) => ({ model, source, name, price_estimate_usd }));
            // A model task's two dynamic picks come first: "let OpenVibe choose" is the built-in every task starts
            // with, and "the cheapest good model" is what Design does signed out. Neither is a single catalogue row,
            // and a search task has neither: it names an engine.
            if (task.kind !== 'search') models.unshift({ model: 'openvibe/auto', source: 'openvibe', name: 'Let OpenVibe choose', price_estimate_usd: null }, { model: 'openvibe/cheapest', source: 'openvibe', name: 'The cheapest good model', price_estimate_usd: null });
            return { models, imageModels: task.kind === 'image' ? models : [] };
        } catch { return { models: [], imageModels: [] }; }
    };
    r.get('/console/defaults', async (req, res) => {
        try {
            const data = await ai.meRequest(req.viewer.token, '/api/v1/admin/task-defaults');
            const optionsByTask = {};
            for (const task of data.tasks || []) optionsByTask[task.name] = await networkModels(task, req.viewer.token);
            return send(res, 200, { viewer: req.viewer, config, path: req.originalUrl, index: false, title: 'AI defaults', head: DEFAULTS_HEAD, body: raw(defaultsPage({ ...data, optionsByTask })) });
        } catch (err) { return page(req, res, 'defaults', {}, err.message, err.status || 502); }
    });
    r.post('/console/defaults', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            const b = req.body;
            const fallbacks = b.fallback == null ? [] : [].concat(b.fallback);
            const value = {
                signed_out: JSON.parse(b.signed_out),
                signed_in: JSON.parse(b.signed_in),
                fallbacks: fallbacks.map((v) => JSON.parse(v)),
                image_model: b.image_model ? JSON.parse(b.image_model) : null,
                // One engine a line; a leading - or − turns it off.
                search_engines: String(b.search_engines || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
                    .map((x) => ({ engine: x.replace(/^[-−]/, ''), enabled: !/^[-−]/.test(x) })),
                max_cost_usd: b.max_cost_usd === '' ? null : Number(b.max_cost_usd),
            };
            await ai.meRequest(req.viewer.token, '/api/v1/admin/task-defaults', { method: 'PUT', body: { defaults: [{ task: b.task, value }] } });
            return res.redirect(303, '/console/defaults');
        } catch (err) { return page(req, res, 'defaults', {}, err.message, err.status || 422); }
    });
    r.get('/console/runs/:id', async (req, res) => {
        try { return page(req, res, 'runs', await ai.adminRequest(`/api/v1/admin/console/run?id=${encodeURIComponent(req.params.id)}`)); }
        catch (err) { return page(req, res, 'runs', {}, err.message || 'AI admin API did not answer.', err.status === 404 ? 404 : 502); }
    });
    r.get('/console/gpus/:model/quote', async (req, res) => {
        try {
            const data = await ai.adminRequest(`/api/v1/admin/console/gpus/${encodeURIComponent(req.params.model)}/quote${req.query.strategy ? `?strategy=${encodeURIComponent(req.query.strategy)}` : ''}`);
            return page(req, res, 'gpus', { quote: data });
        } catch (err) { return page(req, res, 'gpus', {}, err.message || 'The GPU quote is unavailable.', 502); }
    });
    // The Models page asks AI for one provider's page (plan 239; config-agent 12-05: the whole catalogue, every model
    // with its route, timed out before Exchange could page it): ?per_page=60 with only the provider, page and search
    // asked for, each a single short string, so a malformed request never reaches AI as a refused size. An AI without
    // per_page answers the whole list as before, and the view pages it itself.
    const modelsRead = (query, provider = query.provider) => {
        const params = new URLSearchParams({ per_page: String(MODELS_PAGE) });
        const one = (v) => (typeof v === 'string' ? v.trim().slice(0, 80) : '');
        if (one(provider)) params.set('provider', one(provider));
        const at = parseInt(one(query.page), 10);
        if (at > 1) params.set('page', String(Math.min(1000, at)));
        if (one(query.q)) params.set('q', one(query.q));
        return `${READS.models}?${params}`;
    };
    // Small JSON read models for the owner panels and clients. Keep the page renderer out of this path so the
    // provider, model and pricebook sections can be arranged by the console owner without changing the API shape.
    r.get('/console/data/:section', async (req, res) => {
        const section = req.params.section;
        // Every section's data on its own (12-13): a page too big to carry its JSON links here instead.
        if (!Object.hasOwn(READS, section)) return res.sendStatus(404);
        try {
            // The Models data is the page's (plan 239): one provider's page, as the Models page asks for it.
            const data = await ai.adminRequest(section === 'models' ? modelsRead(req.query) : READS[section], readAs(section, req));
            const scrub = (value) => Array.isArray(value) ? value.map(scrub) : value && typeof value === 'object'
                ? Object.fromEntries(Object.entries(value).filter(([key]) => !['api_key', 'secret', 'key_value'].includes(key.toLowerCase())).map(([key, child]) => [key, scrub(child)])) : value;
            return res.set('Cache-Control', 'no-store').json(scrub(data));
        } catch (err) { return res.status(err.status === 404 ? 404 : 502).json({ error: err.message || 'AI admin API did not answer.' }); }
    });
    r.get('/console/providers/:key/models', async (req, res) => {
        try { return page(req, res, 'models', await ai.adminRequest(modelsRead(req.query, req.params.key))); }
        catch { return page(req, res, 'models', {}, 'The models could not be read.', 502); }
    });
    // Images (12-13, the owner: "make the image model options and configuration completely and vastly adjustable via the
    // admin panel … budget … paid models over free preference for some … not more than like $1 per day"): the budget, every
    // image job's policy, every image model's price and switch, and the last pictures (OpenVibe.AI server/images/admin.js).
    const IMAGES_HEAD = raw(`<link rel="stylesheet" href="${asset('css/console-images.css')}">`);
    const imagesView = async (req, res, { error = null, saved = null } = {}, status = 200) => {
        let data = {};
        try { data = await ai.adminRequest('/api/v1/admin/console/images'); } catch (err) { error = error || `OpenVibe.AI did not answer: ${err.message}`; status = err.status || 502; }
        return send(res, status, { viewer: req.viewer, config, path: req.originalUrl, index: false, title: 'Images', head: IMAGES_HEAD,
            body: raw(consoleNav('images') + imagesPage({ data, error, saved })) });
    };
    const dollars = (v) => (v == null || String(v).trim() === '' ? null : Number(v));
    r.get('/console/images', (req, res) => imagesView(req, res, { saved: req.query.saved ? 'Saved.' : null }));
    r.post('/console/images/budget', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest('/api/v1/admin/console/images/budget', { method: 'POST', subject: req.viewer.subject, body: { daily_usd: dollars(req.body.daily_usd), monthly_usd: dollars(req.body.monthly_usd) } });
            return res.redirect(303, '/console/images?saved=1#budget');
        } catch (err) { return imagesView(req, res, { error: err.message }, err.status || 422); }
    });
    r.post('/console/images/model', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest('/api/v1/admin/console/images/models', { method: 'POST', subject: req.viewer.subject, body: {
                provider: String(req.body.provider || ''), model: String(req.body.model || ''), on: req.body.on === '1',
                ...(String(req.body.price_per_picture_usd || '').trim() === '' ? {} : { price_per_picture_usd: Number(req.body.price_per_picture_usd) }) } });
            return res.redirect(303, '/console/images?saved=1#models');
        } catch (err) { return imagesView(req, res, { error: err.message }, err.status || 422); }
    });
    // A job's policy is its owner default on AI's tasks (the same row Defaults edits): the rest of the row is kept.
    r.post('/console/images/task', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            const task = String(req.body.task || '');
            const all = await ai.meRequest(req.viewer.token, '/api/v1/admin/task-defaults');
            const auto = { model: 'openvibe/auto', source: 'openvibe' };
            const current = (all.defaults && all.defaults[task]) || { signed_out: auto, signed_in: auto, fallbacks: [] };
            const prefer = ['free', 'quality', 'order'].includes(req.body.prefer) ? req.body.prefer : 'free';
            const size = /^[0-9]{3,4}x[0-9]{3,4}$/.test(String(req.body.size || '')) ? String(req.body.size) : null;
            const value = { ...current, prefer, size, max_cost_usd: dollars(req.body.max_usd_per_picture), budget_usd_per_day: dollars(req.body.budget_usd_per_day) };
            await ai.meRequest(req.viewer.token, '/api/v1/admin/task-defaults', { method: 'PUT', body: { defaults: [{ task, value }] } });
            return res.redirect(303, `/console/images?saved=1#tasks`);
        } catch (err) { return imagesView(req, res, { error: err.message }, err.status || 422); }
    });
    // Plan credits (12-13, the owner: "free API credits that are included with our Codex and Claude plans … keep track …
    // preference those when we can"): each provider's monthly credit, what it used, today's pace, and the form to set it.
    const creditsView = async (req, res, { error = null, saved = null } = {}, status = 200) => {
        let data = {};
        try { data = await ai.adminRequest('/api/v1/admin/console/credits'); } catch (err) { error = error || `OpenVibe.AI did not answer: ${err.message}`; status = err.status || 502; }
        return send(res, status, { viewer: req.viewer, config, path: req.originalUrl, index: false, title: 'Plan credits', head: IMAGES_HEAD,
            body: raw(consoleNav('credits') + creditsPage({ data, error, saved })) });
    };
    r.get('/console/credits', (req, res) => creditsView(req, res, { saved: req.query.saved ? 'Saved.' : null }));
    r.post('/console/credits', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            const b = req.body || {};
            await ai.adminRequest('/api/v1/admin/console/credits', { method: 'POST', subject: req.viewer.subject, body: {
                provider_key: String(b.provider_key || ''), monthly_usd: Number(b.monthly_usd), resets_day: Number(b.resets_day || 1),
                label: String(b.label || '').trim() || null, source_url: String(b.source_url || '').trim() || null, status: b.on === '1' ? 'active' : 'disabled' } });
            return res.redirect(303, '/console/credits?saved=1');
        } catch (err) { return creditsView(req, res, { error: err.message }, err.status || 422); }
    });
    r.get('/console/:section/:key', async (req, res) => {
        const { section, key } = req.params;
        const path = section === 'providers' && key === 'new' ? '/api/v1/admin/console/providers'
            : ['providers', 'routes', 'templates', 'workflows'].includes(section) ? `/api/v1/${section}/${encodeURIComponent(key)}` : null;
        if (!path) return res.sendStatus(404);
        try { return page(req, res, section, await ai.adminRequest(path)); }
        catch (err) { return page(req, res, section, {}, err.message || 'AI admin API did not answer.', err.status === 404 ? 404 : 502); }
    });
    // ── Picture orientation (pictures, 2026-11-11) ──
    // The detector's owner controls live in AI's `pics.orientation` task defaults; this page shows them, today's
    // count and spend, the last tries, and a check that sends one picture without turning or storing anything.
    const ORIENTATION = 'pics.orientation';
    async function orientationData(req) {
        const [admin, defaults] = await Promise.all([
            ai.adminRequest('/api/v1/admin/orientation'),
            ai.meRequest(req.viewer.token, '/api/v1/admin/task-defaults'),
        ]);
        let models = [];
        try {
            const view = await ai.meRequest(req.viewer.token, `/api/v1/choices?task=${encodeURIComponent(ORIENTATION)}`);
            models = ((view.options && view.options.openvibe) || []).filter((m) => !m.adult)
                .map(({ model, source, name, price_estimate_usd }) => ({ model, source, name, price_estimate_usd }));
        } catch { /* the saved value still renders */ }
        // A model task's two dynamic picks come first, as on the defaults page: "let OpenVibe choose" and "the
        // cheapest good model" are not catalogue rows, and the seeded value is openvibe/auto.
        for (const pick of [{ model: 'openvibe/auto', source: 'openvibe', name: 'Let OpenVibe choose', price_estimate_usd: null }, { model: 'openvibe/cheapest', source: 'openvibe', name: 'The cheapest good model', price_estimate_usd: null }]) {
            if (!models.some((m) => m.model === pick.model && m.source === pick.source)) models.unshift(pick);
        }
        return { ...admin, models, current: (defaults.defaults || {})[ORIENTATION] || null };
    }
    r.get('/console/orientation', async (req, res) => {
        try {
            const data = await orientationData(req);
            return send(res, 200, {
                viewer: req.viewer, config, path: req.originalUrl, index: false, title: 'Picture orientation',
                head: raw('<script src="/js/console-orientation.js" defer></script>'),
                body: raw(consolePage({ section: 'orientation', data: { ...data, saved: req.query.saved === '1' } })),
            });
        } catch (err) { return page(req, res, 'orientation', {}, err.message || 'The detector setting could not be read.', err.status || 502); }
    });
    r.post('/console/orientation', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            const b = req.body || {};
            const current = (await ai.meRequest(req.viewer.token, '/api/v1/admin/task-defaults')).defaults[ORIENTATION] || {};
            const model = b.model ? JSON.parse(b.model) : (current.signed_in || { model: 'openvibe/auto', source: 'openvibe' });
            const value = {
                ...current,
                signed_out: model, signed_in: model,
                method: b.method === 'vision' ? 'vision' : 'off',
                confidence: b.confidence === '' || b.confidence == null ? 0.8 : Number(b.confidence),
                daily_cap: b.daily_cap === '' || b.daily_cap == null ? null : Number(b.daily_cap),
                budget_usd_per_day: b.budget_usd_per_day === '' || b.budget_usd_per_day == null ? null : Number(b.budget_usd_per_day),
            };
            await ai.meRequest(req.viewer.token, '/api/v1/admin/task-defaults', { method: 'PUT', body: { defaults: [{ task: ORIENTATION, value }] } });
            return res.redirect(303, '/console/orientation?saved=1');
        } catch (err) {
            try {
                const data = await orientationData(req);
                return send(res, err.status || 422, {
                    viewer: req.viewer, config, path: req.originalUrl, index: false, title: 'Picture orientation',
                    head: raw('<script src="/js/console-orientation.js" defer></script>'),
                    body: raw(consolePage({ section: 'orientation', data, error: err.message || 'That setting was not saved.' })),
                });
            } catch { return page(req, res, 'orientation', {}, err.message || 'That setting was not saved.', err.status || 502); }
        }
    });
    r.post('/console/orientation/try', express.json({ limit: '3mb' }), async (req, res) => {
        if (!sameOrigin(req)) return res.status(403).json({ error: 'A check comes from this page only.' });
        try {
            const out = await ai.meRequest(req.viewer.token, '/api/v1/vision/orientation', { method: 'POST', body: { image: req.body && req.body.image } });
            return res.set('Cache-Control', 'no-store').json(out);
        } catch (err) { return res.status(err.status || 502).json({ error: err.message || 'The detector did not answer.', code: err.code || null }); }
    });

    // Setup (plan §AD.9, one API with Network's /admin/ai/setup): a job's monthly cap and the pictures each person may
    // make a day, saved through AI's setup API, then back to the section.
    r.post('/console/setup/caps/:step', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        const raw = String((req.body && req.body.cap_usd) || '').trim();
        const cap = raw === '' ? null : Number(raw);
        if (cap !== null && (!Number.isFinite(cap) || cap < 0)) return page(req, res, 'setup', {}, 'A cap is a number of dollars, or empty for no cap.', 422);
        try { await ai.adminRequest(`/api/v1/setup/caps/${encodeURIComponent(req.params.step)}`, { method: 'PUT', body: { cap_usd: cap } }); return res.redirect(303, '/console/setup'); }
        catch (err) { return page(req, res, 'setup', {}, err.message || 'OpenVibe.AI did not save the cap.', 502); }
    });
    r.post('/console/setup/free/pictures', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        const n = Number(String((req.body && req.body.per_day) || '').trim());
        if (!Number.isInteger(n) || n < 0 || n > 1000) return page(req, res, 'setup', {}, 'Pictures a day is a whole number from 0 to 1000.', 422);
        try { await ai.adminRequest('/api/v1/setup/free/pictures', { method: 'PUT', body: { per_day: n } }); return res.redirect(303, '/console/setup'); }
        catch (err) { return page(req, res, 'setup', {}, err.message || 'OpenVibe.AI did not save it.', 502); }
    });

    r.get(['/console', '/console/:section'], async (req, res) => {
        const section = req.params.section || 'overview';
        const endpoint = READS[section];
        if (!endpoint) return res.sendStatus(404);
        try {
            const data = await ai.adminRequest(section === 'models' ? modelsRead(req.query)
                : endpoint + (req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : ''), readAs(section, req));
            if (section === 'providers') {
                // Each provider's spend cap and what it spent (AI's owner-inference read). A read that fails leaves the
                // cards without a cap line rather than the page.
                try {
                    const inf = await ai.adminRequest('/api/v1/admin/console/owner-inference');
                    data.caps = Object.fromEntries((inf.providers || []).map((p) => [p.key, { spend_cap: p.spend_cap || null, spend: p.spend || null }]));
                } catch { data.caps = null; }
                // What each cap really holds (plan item 36): AI's read-only cap-coverage. A read that fails is said on the
                // page (coverage null), never shown as caps that cover everything.
                try { data.coverage = await ai.adminRequest('/api/v1/admin/console/cap-coverage'); } catch { data.coverage = null; }
            }
            // The Models page shows one provider at a time when the catalogue is large (?provider=, 12-13).
            if (section === 'models' && data && typeof data === 'object' && !Array.isArray(data)) {
                data.selected_provider = String(req.query.provider || '').slice(0, 80);
                // Within a provider (12-13): a page of models and a name search, so no page holds hundreds of forms.
                data.models_page = Math.max(1, Math.min(1000, parseInt(req.query.page, 10) || 1));
                data.models_q = String(req.query.q || '').trim().slice(0, 80);
            }
            if (section === 'supply') {
                // The GPU supply section also shows the owner's provider policy and what the provisioner
                // is doing. A read that fails leaves the rest of the page usable.
                try { data.policy = await ai.adminRequest('/api/v1/admin/console/gpu-policy'); } catch { data.policy = null; }
                try { data.gpus = await ai.adminRequest('/api/v1/admin/console/gpus'); } catch { data.gpus = null; }
            }
            if (section === 'usage' && data && typeof data === 'object' && !Array.isArray(data)) {
                // People and projects by name from Network (server/console-names.js): at most 30 lookups, about 2 s
                // each, kept 10 minutes. A lookup that fails leaves only that name out ("A person · usr_01KK…").
                // The free allowance's subjects come last, so the requesters keep their names when the 30 run out.
                const keys = [data.filters && data.filters.requester, ...(Array.isArray(data.byRequester) ? data.byRequester.map((g) => g && g.key) : []),
                    ...(Array.isArray(data.free_allowance) ? data.free_allowance.map((f) => f && f.subject) : [])].filter(Boolean);
                try { data.names = await names.resolve(keys, { token: req.viewer.token, subject: req.viewer.subject }); } catch { data.names = {}; }
            }
            if (section === 'abuse') {
                const review = await abuseReview();
                return page(req, res, section, data, null, 200, { review, notice: await reviewedNotice(req, review) });
            }
            return page(req, res, section, data);
        } catch (err) {
            if (section !== 'abuse') return page(req, res, section, {}, err.message || 'AI admin API did not answer.', err.status === 404 ? 404 : 502);
            const review = await abuseReview();
            return page(req, res, section, {}, err.message || 'AI admin API did not answer.', err.status === 404 ? 404 : 502, { review, notice: await reviewedNotice(req, review) });
        }
    });
    const sameOrigin = (req) => {
        const origin = req.get('origin');
        if (!origin) return false;
        try { return new URL(origin).origin === new URL(config.baseUrl).origin; } catch { return false; }
    };
    // A provider's spend cap (12-10): monthly and daily dollars, empty for none. AI skips a provider over its cap.
    r.post('/console/providers/:key/spend-cap', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        const key = String(req.params.key || '');
        if (!/^[a-z0-9][a-z0-9._-]{0,80}$/.test(key)) return res.sendStatus(404);
        const dollars = (v) => {
            const t = String(v == null ? '' : v).trim().replace(/^\$/, '');
            if (t === '') return { ok: true, value: null };
            if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return { ok: false };
            return { ok: true, value: Number(t) };
        };
        const monthly = dollars(req.body && req.body.monthly_usd);
        const daily = dollars(req.body && req.body.daily_usd);
        if (!monthly.ok || !daily.ok) return page(req, res, 'providers', {}, 'A cap is dollars, like 10 or 10.50, or empty for no cap.', 422);
        try {
            await ai.adminRequest('/api/v1/admin/console/owner-inference/spend-caps', {
                method: 'POST', subject: req.viewer.subject, body: { provider_key: key, monthly_usd: monthly.value, daily_usd: daily.value },
            });
            return res.redirect(303, `/console/providers#p-${encodeURIComponent(key)}`);
        } catch (err) {
            return page(req, res, 'providers', {}, err.message || 'OpenVibe.AI did not save the cap.', err.status && err.status < 500 ? err.status : 502);
        }
    });
    r.post('/console/orders/:capability', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        let choices;
        try { choices = JSON.parse(String(req.body.choices || '[]')); }
        catch { return page(req, res, 'orders', {}, 'Choices must be a JSON array.', 422); }
        if (!Array.isArray(choices) || !['0', '1'].includes(req.body.enabled)) return res.sendStatus(422);
        try {
            await ai.adminRequest(`/api/v1/admin/console/orders/${encodeURIComponent(req.params.capability)}`, {
                method: 'POST', subject: req.viewer.subject, body: { enabled: req.body.enabled === '1', choices },
            });
            return res.redirect(303, '/console/orders');
        } catch (err) { return page(req, res, 'orders', {}, 'Provider order could not be saved.', err.status === 422 ? 422 : 502); }
    });
    r.post('/console/supply', async (req,res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        const enabled = req.body.enabled === '1';
        if (enabled && String(req.body.confirm || '').trim().toLowerCase() !== 'open') {
            return page(req, res, 'supply', {}, 'Type open in the confirmation field to turn on live supply. Nothing was changed.', 422);
        }
        const body = { model: req.body.model, runtime: req.body.runtime, enabled };
        for (const k of ['input_per_million','output_per_million','hourly_ceiling_usd','monthly_ceiling_usd','required_vram_mb','idle_minutes']) body[k] = Number(req.body[k]);
        try { await ai.adminRequest('/api/v1/admin/console/supply', { method:'POST', subject:req.viewer.subject, body }); return res.redirect(303,'/console/supply'); }
        catch (err) { return page(req,res,'supply',{},err.message || 'Supply settings could not be saved.',err.status === 409 || err.status === 422 ? err.status : 502); }
    });
    const nanoOfUsd = (value) => {
        if (value == null || value === '') return null;
        const n = Number(value);
        return Number.isFinite(n) && n >= 0 ? String(BigInt(Math.round(n * 1e9))) : null;
    };
    r.post('/console/gpu-policy/:scope', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        const scope = String(req.params.scope || '');
        const input = req.body || {};
        const body = {};
        for (const key of ['enabled', 'interruptible_allowed', 'quote_only']) if (Object.hasOwn(input, key)) body[key] = input[key] === '1';
        for (const key of ['order', 'max_replicas', 'monthly_cap_share_percent']) if (Object.hasOwn(input, key)) body[key] = Number(input[key]);
        for (const [usd, nano] of [['monthly_cap_usd', 'monthly_cap_nano'], ['interactive_cap_usd', 'interactive_cap_nano'], ['batch_cap_usd', 'batch_cap_nano'], ['max_hourly_usd', 'max_hourly_nano']]) {
            if (Object.hasOwn(input, usd)) body[nano] = nanoOfUsd(input[usd]);
        }
        for (const key of ['monthly_cap_nano', 'interactive_cap_nano', 'batch_cap_nano', 'max_hourly_nano']) if (Object.hasOwn(input, key)) body[key] = input[key] || null;
        if (Object.hasOwn(input, 'classes')) body.classes = String(input.classes).split(',').map(x => x.trim()).filter(Boolean);
        if (Object.hasOwn(input, 'regions')) body.regions = String(input.regions).split(',').map(x => x.trim()).filter(Boolean);
        if (Object.hasOwn(input, 'options')) {
            try { body.options = input.options ? JSON.parse(String(input.options)) : {}; }
            catch { return page(req, res, 'supply', {}, 'Provider options are not valid JSON.', 422); }
        }
        try {
            await ai.adminRequest(`/api/v1/admin/console/gpu-policy/${encodeURIComponent(scope)}`, {
                method: 'POST', subject: req.viewer.subject, role: req.viewer.role, body,
            });
            return res.redirect(303, '/console/supply');
        } catch (err) { return page(req, res, 'supply', {}, err.message || 'GPU supply policy could not be saved.', err.status === 422 ? 422 : 502); }
    });
    r.post('/console/gpu-policy/:scope/key', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest(`/api/v1/admin/console/gpu-policy/${encodeURIComponent(req.params.scope)}/key`, {
                method: 'POST', subject: req.viewer.subject, role: req.viewer.role,
                body: { api_key: String(req.body.api_key || '') },
            });
            return res.redirect(303, '/console/supply');
        } catch (err) { return page(req, res, 'supply', {}, err.message || 'GPU provider key could not be saved.', err.status === 422 ? 422 : 502); }
    });
    r.post('/console/providers', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest('/api/v1/admin/console/providers', { method: 'POST', subject: req.viewer.subject, body: {
                ...req.body, vision: req.body.vision === '1',
            } });
            return res.redirect(303, '/console/providers');
        } catch (err) { return page(req, res, 'providers', {}, err.message || 'The provider could not be added.', 502); }
    });
    r.post('/console/providers/:key/:action', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        const key = encodeURIComponent(req.params.key);
        const action = req.params.action;
        try {
            if (action === 'status') {
                const endpoint = req.body.status === 'disabled' ? 'disable' : 'enable';
                await ai.adminRequest(`/api/v1/providers/${key}/${endpoint}`, { method: 'POST', subject: req.viewer.subject });
            } else if (action === 'reset') await ai.adminRequest(`/api/v1/providers/${key}/reset`, { method: 'POST', subject: req.viewer.subject });
            else if (action === 'key') await ai.adminRequest(`/api/v1/admin/console/providers/${key}/key`, { method: 'POST', subject: req.viewer.subject, body: { api_key: String(req.body.api_key || '') } });
            else if (action === 'remove-key') await ai.adminRequest(`/api/v1/admin/console/providers/${key}/key`, { method: 'DELETE', subject: req.viewer.subject });
            else if (action === 'check') {
                const pasted = Boolean(req.body.api_key);
                const result = await ai.adminRequest(`/api/v1/admin/console/providers/${key}/check`, { method: 'POST', subject: req.viewer.subject,
                    ...(pasted ? { body: { api_key: String(req.body.api_key) } } : {}) });
                if (pasted) {
                    const data = await ai.adminRequest('/api/v1/admin/console/providers');
                    data.providers = (data.providers || []).map(p => p.key === req.params.key ? { ...p, last_check: result } : p);
                    return page(req, res, 'providers', data);
                }
            }
            else if (action === 'sync') {
                await ai.adminRequest(`/api/v1/admin/console/providers/${key}/sync`, { method: 'POST', subject: req.viewer.subject });
                return res.redirect(303, `/console/providers/${key}/models`);
            } else if (action === 'model-settings') await ai.adminRequest(`/api/v1/admin/console/providers/${key}/model-settings`, { method: 'POST', subject: req.viewer.subject, body: {
                auto_list_new_models: req.body.auto_list_new_models === '1', model_sync_interval_minutes: Number(req.body.model_sync_interval_minutes || 0),
            } });
            else if (action === 'settings') await ai.adminRequest(`/api/v1/providers/${key}`, { method: 'PATCH', subject: req.viewer.subject, body: {
                status: req.body.status, provider_access: req.body.provider_access, priority: Number(req.body.preference_order),
                markup_percent: Number(req.body.markup_percent), uncensored: req.body.uncensored === '1',
            } });
            else return res.sendStatus(404);
            return res.redirect(303, '/console/providers');
        } catch { return page(req, res, 'providers', {}, 'The change could not be saved.', 502); }
    });
    r.post('/console/provider-credits', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest('/api/v1/admin/console/provider-credits', { method: 'POST', subject: req.viewer.subject, body: { ...req.body, amount_usd: Number(req.body.amount_usd), remaining_as_of_usd: req.body.remaining_as_of_usd === '' ? Number(req.body.amount_usd) : Number(req.body.remaining_as_of_usd) } });
            return res.redirect(303, '/console/providers');
        } catch (err) { return page(req, res, 'providers', {}, err.message || 'The credit record could not be saved.', 502); }
    });
    r.post('/console/provider-credit-plans', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest('/api/v1/admin/console/provider-credit-plans', { method: 'POST', subject: req.viewer.subject, body: {
                provider: String(req.body.provider || ''),
                label: String(req.body.label || ''),
                monthly_usd: Number(req.body.monthly_usd),
                renews_day: Number(req.body.renews_day),
                starts_on: String(req.body.starts_on || ''),
                ends_on: req.body.ends_on ? String(req.body.ends_on) : null,
                prorate_first: req.body.prorate_first === '1',
                notes: req.body.notes ? String(req.body.notes) : null,
            } });
            return res.redirect(303, '/console/providers');
        } catch (err) { return page(req, res, 'providers', {}, err.message || 'The plan could not be saved.', 502); }
    });
    r.post('/console/provider-credit-plans/:id', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest(`/api/v1/admin/console/provider-credit-plans/${encodeURIComponent(req.params.id)}`, { method: 'POST', subject: req.viewer.subject, body: { active: req.body.active === '1' } });
            return res.redirect(303, '/console/providers');
        } catch (err) { return page(req, res, 'providers', {}, err.message || 'The plan could not be changed.', 502); }
    });
    r.post('/console/provider-credit-preference', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest('/api/v1/admin/console/provider-credit-preference', { method: 'POST', subject: req.viewer.subject, body: { provider: req.body.provider, enabled: req.body.enabled === '1', floor_usd: Number(req.body.floor_usd) } });
            return res.redirect(303, '/console/providers');
        } catch (err) { return page(req, res, 'providers', {}, err.message || 'The credit preference could not be saved.', 502); }
    });
    r.post('/console/provider-session-credentials', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest('/api/v1/admin/console/provider-session-credentials', { method: 'POST', subject: req.viewer.subject, body: req.body });
            return res.redirect(303, '/console/providers');
        } catch { return page(req, res, 'providers', {}, 'The provider session could not be saved.', 502); }
    });
    r.post('/console/provider-session-credentials/:id/remove', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest(`/api/v1/admin/console/provider-session-credentials/${encodeURIComponent(req.params.id)}`, { method: 'DELETE', subject: req.viewer.subject });
            return res.redirect(303, '/console/providers');
        } catch { return page(req, res, 'providers', {}, 'The provider session could not be removed.', 502); }
    });
    r.post('/console/workflows/:key/versions/:version/status', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest(`/api/v1/workflows/${encodeURIComponent(req.params.key)}/versions/${encodeURIComponent(req.params.version)}/status`, { method: 'POST', subject: req.viewer.subject, body: { status: req.body.status } });
            return res.redirect(303, '/console/workflows');
        } catch (err) { return page(req, res, 'workflows', {}, err.message || 'The change could not be saved.', 502); }
    });
    r.post('/console/models/:provider/:model/status', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            const status = req.body.status === 'disabled' ? 'disabled' : 'active';
            await ai.adminRequest(`/api/v1/models/${encodeURIComponent(req.params.provider)}/${encodeURIComponent(req.params.model)}`, { method: 'PATCH', subject: req.viewer.subject, body: { status } });
            return res.redirect(303, '/console/models');
        } catch (err) { return page(req, res, 'models', {}, err.message || 'The change could not be saved.', 502); }
    });
    // The owner's one action that opens an offer: approve its waiting prices and switch the provider and model on
    // (AI's server/exchange/offers.js). A missing key or price comes back as the plain sentence AI answered.
    r.post('/console/models/:provider/:model/open', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest(`/api/v1/admin/console/models/${encodeURIComponent(req.params.provider)}/${encodeURIComponent(req.params.model)}/open`, {
                method: 'POST', subject: req.viewer.subject, body: {},
            });
            return res.redirect(303, '/console/models');
        } catch (err) { return page(req, res, 'models', {}, err.message || 'The offer could not be opened.', err.status === 409 ? 409 : 502); }
    });
    r.post('/console/models/:provider/:model/settings', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest(`/api/v1/models/${encodeURIComponent(req.params.provider)}/${encodeURIComponent(req.params.model)}`, {
                method: 'PATCH', subject: req.viewer.subject, body: { display_name: String(req.body.display_name || ''), content_tier: req.body.content_tier },
            });
            return res.redirect(303, `/console/providers/${encodeURIComponent(req.params.provider)}/models`);
        } catch { return page(req, res, 'models', {}, 'The model settings could not be saved.', 502); }
    });
    r.post('/console/models/:provider/:model/override', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        const number = (value) => value === '' || value == null ? null : Number(value);
        try {
            const cost = {};
            for (const [form, field] of [['input_per_million', 'in_per_mtok'], ['cached_per_million', 'cached_per_mtok'], ['output_per_million', 'out_per_mtok']])
                if (Object.prototype.hasOwnProperty.call(req.body, form)) cost[field] = number(req.body[form]);
            // "Use the accepted price" clears the owner's price (AI deletes it on null).
            const override = req.body.clear === '1' ? null : { reason: String(req.body.reason || ''), cost };
            await ai.adminRequest(`/api/v1/models/${encodeURIComponent(req.params.provider)}/${encodeURIComponent(req.params.model)}`, {
                method: 'PATCH', subject: req.viewer.subject, body: { owner_override: override },
            });
            return res.redirect(303, '/console/models');
        } catch (err) { return page(req, res, 'models', {}, err.message || 'The model price override could not be saved.', 502); }
    });
    r.post('/console/quotas', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            const b = req.body || {};
            const body = { scope_type: String(b.scope_type || ''), scope_id: String(b.scope_id || ''), window: String(b.window || 'day') };
            for (const k of ['max_requests', 'max_tokens', 'max_cost_usd']) if (b[k] !== '' && b[k] != null) body[k] = Number(b[k]);
            await ai.adminRequest('/api/v1/quotas', { method: 'POST', subject: req.viewer.subject, body });
            return res.redirect(303, '/console/quotas');
        } catch (err) { return page(req, res, 'quotas', {}, err.message || 'The quota could not be saved.', 502); }
    });
    r.post('/console/cache/purge', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            const q = req.body.workflow ? `?workflow=${encodeURIComponent(req.body.workflow)}` : '';
            await ai.adminRequest(`/api/v1/cache${q}`, { method: 'DELETE', subject: req.viewer.subject });
            return res.redirect(303, '/console/cache');
        } catch (err) { return page(req, res, 'cache', {}, err.message || 'The cache could not be purged.', 502); }
    });
    r.post('/console/gpus/:model/:action', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest(`/api/v1/admin/console/gpus/${encodeURIComponent(req.params.model)}/${encodeURIComponent(req.params.action)}`, { method: 'POST', subject: req.viewer.subject });
            return res.redirect(303, '/console/gpus');
        } catch (err) { return page(req, res, 'gpus', {}, err.message || 'The GPU request could not be saved.', 502); }
    });
    r.post('/console/pricebook/changes/:id', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest(`/api/v1/admin/console/pricebook/changes/${encodeURIComponent(req.params.id)}`, { method: 'POST', subject: req.viewer.subject, body: { decision: req.body.decision } });
            return res.redirect(303, '/console/pricebook');
        } catch (err) { return page(req, res, 'pricebook', {}, err.message || 'The price decision could not be saved.', 502); }
    });
    // Several changes at once (a model's three prices, a provider's, everything waiting): one by one, never in
    // parallel, because each approval rewrites its model's cost row from a fresh read.
    r.post('/console/pricebook/decide', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        const decision = String(req.body.decision) === 'approve' ? 'approve' : 'reject';
        const ids = [...new Set(String(req.body.ids || '').split(',').map((s) => s.trim().slice(0, 60)).filter(Boolean))].slice(0, 500);
        if (!ids.length) return res.redirect(303, '/console/pricebook');
        const failed = [];
        for (const id of ids) {
            try {
                await ai.adminRequest(`/api/v1/admin/console/pricebook/changes/${encodeURIComponent(id)}`, { method: 'POST', subject: req.viewer.subject, body: { decision } });
            } catch (err) { failed.push(err.message || 'refused'); }
        }
        if (!failed.length) return res.redirect(303, '/console/pricebook');
        return page(req, res, 'pricebook', {}, `${failed.length} of ${ids.length} could not be saved: ${failed[0]}`, 502);
    });
    r.post('/console/pricebook/run', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest('/api/v1/admin/console/pricebook/run', { method: 'POST', subject: req.viewer.subject });
            return res.redirect(303, '/console/pricebook');
        } catch (err) { return page(req, res, 'pricebook', {}, err.message || 'The price book could not run.', 502); }
    });
    // The reviewed readings bundled with AI's release go into the waiting list; the owner still decides each price,
    // and loading creates a model row disabled when one does not exist. Nothing is approved by this route.
    r.post('/console/pricebook/confirmed', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            const data = await ai.adminRequest('/api/v1/admin/console/pricebook');
            const proposals = Array.isArray(data.confirmed) ? data.confirmed : [];
            if (!proposals.length) return res.redirect(303, '/console/pricebook');
            await ai.adminRequest('/api/v1/admin/console/pricebook/proposals', { method: 'POST', subject: req.viewer.subject, body: { proposals } });
            return res.redirect(303, '/console/pricebook');
        } catch (err) { return page(req, res, 'pricebook', {}, err.message || 'The reviewed readings could not be loaded.', err.status === 422 ? 422 : 502); }
    });
    r.post('/console/exchange/credits/:id/resolve', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest(`/api/v1/admin/console/exchange/credits/${encodeURIComponent(req.params.id)}/resolve`, { method: 'POST', subject: req.viewer.subject });
            return res.redirect(303, '/console/exchange');
        } catch (err) { return page(req, res, 'exchange', {}, err.message || 'The settle row could not be resolved.', 502); }
    });
    // An operator's disposition of one abuse review case: acknowledged, dismissed or escalated, with an optional note.
    // AI takes only an open case (a second answer is 409, a folded or unknown case 404); whatever happened, the page
    // that follows reads the queue again, so a lost reply or a double click shows the case as it really stands.
    r.post('/console/abuse/review/:id', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        const id = String(req.params.id || '');
        const status = String(req.body.status || '');
        const again = async (notice, code, review) => {
            let data = {}; let error = null;
            try { data = await ai.adminRequest(READS.abuse); } catch (err) { error = err.message || 'AI admin API did not answer.'; }
            return page(req, res, 'abuse', data, error, code, { review: review === undefined ? await abuseReview() : review, notice });
        };
        if (!/^[1-9][0-9]{0,15}$/.test(id) || !abuseView.STATUSES.includes(status)) return again({ kind: 'error', text: 'Choose Acknowledge, Dismiss or Escalate on a case.' }, 422);
        const note = String(req.body.note || '').trim().slice(0, 2000) || null;
        let failure = null; let out = null;
        try {
            out = await ai.adminRequest(`/api/v1/admin/console/abuse-review/${id}/disposition`, { method: 'POST', subject: req.viewer.subject, body: { status, note } });
        } catch (err) { failure = err; }
        // Saved only when AI's answer names this case and this disposition; a 200 that says anything else is no answer.
        if (!failure && out && String(out.id) === id && out.status === status) return res.redirect(303, `/console/abuse?reviewed=${id}&as=${status}#review`);
        if (failure && failure.status === 409) return again({ kind: 'warn', text: 'That case was already reviewed. It is shown below as it stands.' }, 409);
        // Anything else is told from the queue as AI holds it now: a reply lost after AI saved is not "not saved", and a
        // 404 from an AI that lacks the route (an older release) is not "the case is gone".
        const review = await abuseReview();
        const readable = Boolean(review && Array.isArray(review.cases));
        let c = caseIn(review, id);
        for (const s of readable && !c ? [status, 'open'] : []) if (!c) c = caseIn(await abuseReview(`?status=${s}&limit=500`), id);
        if (failure && failure.status === 404 && readable && !c) return again({ kind: 'warn', text: 'That case is no longer in the queue.' }, 404, review);
        if (c && c.status !== 'open') return again({ kind: 'warn', text: `OpenVibe.AI did not confirm the review. The case now reads ${c.status}.` }, 502, review);
        if (c) return again({ kind: 'error', text: 'OpenVibe.AI did not save the review. The case is still open.' }, 502, review);
        if (readable) return again({ kind: 'error', text: 'OpenVibe.AI did not confirm the review, and the case is not among those it lists now. Look again in a minute before reviewing it again.' }, 502, review);
        return again({ kind: 'error', text: 'OpenVibe.AI did not confirm the review, and the queue could not be read to check whether it was saved. Look again in a minute before reviewing it again.' }, 502, review);
    });
    r.post('/console/runs/:id/cancel', async (req, res) => {
        if (!sameOrigin(req)) return res.sendStatus(403);
        try {
            await ai.adminRequest(`/api/v1/admin/console/runs/${encodeURIComponent(req.params.id)}/cancel`, { method: 'POST', subject: req.viewer.subject });
            return res.redirect(303, '/console/runs');
        } catch (err) { return page(req, res, 'runs', {}, err.message || 'The run could not be cancelled.', 502); }
    });
    return r;
}

module.exports = { createConsoleRoutes, READS };
