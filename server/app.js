'use strict';

/**
 * OpenVibe.Exchange — Express app factory; server/index.js listens, tests build their own instance with a temp
 * database and a mock Network.
 *
 *   /, /models, /m/:org/:model, /chat, /api, /sell, /uncensored, /ai   the pages (http/pages.js)
 *   /api/v1/*                                                         410: Exchange v1 is retired
 *   /auth/*                                                           Network SSO with PKCE (auth/sso.js)
 *   /api/health, /api/ready, /release.json, /metrics                  (loopback only)
 *   /internal/events                                                  account export/deletion (loopback only)
 *
 * The site is a read of OpenVibe.AI (server/ai.js): the catalog, the usage, and the chat runs it makes for a
 * person. Exchange keeps two things of its own: a person's chats and their 18+ confirmation. Nothing is
 * written to Exchange v1's tables any more: they stay as they are, read-only.
 */
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const contracts = require('openvibe-contracts');
const cache = require('openvibe-shared/cache-policy');

const configLib = require('./config');
const { openStore } = require('./db');
const { createKeyStore } = require('./auth/keys');
const { createSso } = require('./auth/sso');
const { createPrincipal } = require('./http/principal');
const { createAi } = require('./ai');
const { createActor } = require('./actor');
const { createNetwork } = require('./network');
const { createBench } = require('./bench');
const { createReport } = require('./report');
const { createCompare } = require('./compare');
const { createOpenApi } = require('./openapi');
const { createBilling } = require('./billing');
const { createCode } = require('./code');
const { createCodeRoutes } = require('./http/code');
const { createEstimateRoutes } = require('./http/estimate');
const { createArenaStore } = require('./arena/store');
const { createCatalogHistory } = require('./catalog-history');
const { createChatStore, createAdultStore } = require('./chat/store');
const { createCharacterStore, createCompanionChatStore } = require('./companions/store');
const { createGroupStore } = require('./companions/group');
const { createVoiceClient } = require('./companions/voice');
const { createSharing } = require('./sharing');
const { createAdultAccount } = require('./companions/adult');
const { createMemoryClient, createCompanionNotes } = require('./companions/memory');
const { createLorebooks } = require('./companions/lorebook');
const { createLocker } = require('./companions/locker');
const { createNoteTaker } = require('./companions/taking-notes');
const { createPageRoutes } = require('./http/pages');
const { createConsoleRoutes } = require('./http/console');
const { createArenaRoutes } = require('./http/arena');
const { createCompareApi } = require('./http/compare');
const { createCompareSite } = require('./http/compare-site');
const { createCompanionRoutes } = require('./http/companions');
const { createServiceReadiness } = require('./observability');
const { assetVersion, send } = require('./render/layout');
const { raw } = require('./render/html');

const accountDataLib = require('./identity/account-data');
const { createNetworkSender } = require('openvibe-sdk/account-data');
const analytics = require('openvibe-sdk/analytics');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const VERSION = require('../package.json').version;
// The prefixes app.use() mounts routers at below, as written, so request counting names a route by its template.
const MOUNTS = ['/auth', '/internal/events', '/shared', '/api/v1/arena', '/api/v1/detect', '/api/v1/analysis', '/api/v1/compare', '/api/v1/estimate', '/api/v1', '/api'];
const { createHttpTelemetry } = require('openvibe-sdk/service');
const { createPgTelemetrySink } = require('openvibe-sdk/telemetry');

/**
 * opts: config, store, now (clock), fetchImpl (Network), ai (a stand-in client) / aiFetchImpl, log, valkey,
 * accountSend (a stand-in for Network's internal routes; tests only), telemetrySink.
 */
async function createApp(opts = {}) {
    const config = opts.config || configLib.load();
    const log = opts.log || console;
    const fetchImpl = opts.fetchImpl || globalThis.fetch;
    const s = opts.store || await openStore(config, { now: opts.now, log });
    // IndexNow (openvibe-shared/indexnow): created once from INDEXNOW_KEY; unset → off, nothing mounted,
    // nothing sent. The new pages ping it after a deploy (server/index.js), and the key file is served here.
    let indexnow = opts.indexnow !== undefined ? opts.indexnow : require('openvibe-shared/indexnow').createIndexNow({
        host: config.baseUrl, key: config.indexnow.key, ...(opts.fetchImpl ? { fetch: fetchImpl } : {}), log,
    });

    // The sharing system's own DDL (openvibe-sdk/share). The migration role creates it in production; the runtime

    const keys = createKeyStore({ config, fetchImpl, log });
    const sso = createSso({ config, keys, fetchImpl, now: s.now, log });
    const principal = createPrincipal({ config, keys });

    const ai = opts.ai || createAi({ config, fetchImpl: opts.aiFetchImpl || globalThis.fetch, log, now: s.now });
    const actor = opts.actor || createActor({ config, fetchImpl: opts.actorFetchImpl || globalThis.fetch, log, now: s.now });
    // Network, read and changed with the person's own token: their machines and their machine pools.
    const network = opts.network || createNetwork({ config, fetchImpl, log });
    const bench = opts.bench || createBench({ config, fetchImpl: opts.benchFetchImpl || globalThis.fetch, log, now: s.now });
    // Report's public performance rows (a model's Measured panel) and a person's own AI usage.
    const report = opts.report || createReport({ config, fetchImpl: opts.reportFetchImpl || globalThis.fetch, log, now: s.now });
    // openvibe.compare's engine (server/compare.js): the join of AI's price/speed/privacy/tier with Bench's quality.
    const compare = createCompare({ s, ai, bench, config, now: s.now, log });
    const analysis = opts.analysis || require('./analysis').createAnalysis({ config, ai, bench, fetchImpl: opts.aiFetchImpl || globalThis.fetch, now: s.now });
    const arenaStore = createArenaStore(s);
    const history = createCatalogHistory({ s, log });
    const chats = createChatStore(s);
    const adult = createAdultStore(s);
    // Companions (2026-11-06): the cards, their chats, and the one sharing system they use.
    const characters = createCharacterStore(s);
    const companionChats = createCompanionChatStore(s);
    // Group chats (step 5) and the voice (step 6): the groups of the person, and the client that asks
    // OpenVibe.Chat for the sound of an answer in the character's own voice.
    const groups = createGroupStore(s);
    const voice = createVoiceClient({ config, fetchImpl, log });
    const sharing = createSharing({ db: s.db, config, fetchImpl, log });
    // The 18+ confirmation, read from the account on Network (Network PR #587).
    const adultAccount = createAdultAccount({ config, fetchImpl, log, now: s.now });
    // The memory notes (stage 3): the index here, the text in the person's own memory (OpenVibe.AI's M2 store),
    // read and written with the person's own session token. The lorebook (stage 4) is ours, and the Locker
    // (openvibe-sdk/locker) seals what the person asks to be sealed.
    const memory = createMemoryClient({ config, fetchImpl: opts.aiFetchImpl || globalThis.fetch, log });
    const notes = createCompanionNotes({ db: s.db, memory, config, log });
    const lorebooks = createLorebooks({ db: s.db, config, log });
    const locker = createLocker({ config, fetchImpl, log });
    const noteTaker = createNoteTaker({ actor, notes, config, log });

    // Account export and deletion (ADR-033). The sender posts to Network's internal routes with this service's own
    // client-credentials token; a test injects a stand-in through opts.accountSend.
    const accountData = accountDataLib.create({ db: s.db, log });
    const accountSend = opts.accountSend || (config.oauth.clientSecret
        ? createNetworkSender({ networkInternalUrl: config.networkInternalUrl, clientId: config.oauth.clientId, clientSecret: config.oauth.clientSecret, fetch: fetchImpl })
        : async () => { throw new Error('OV_OAUTH_CLIENT_SECRET is not set: Exchange cannot answer account events'); });

    const openapi = createOpenApi({ config, fetchImpl: opts.openapiFetch || globalThis.fetch, log });
    // Billing's words on whether payments are open, beside the keys (server/billing.js); a test hands its own.
    const billing = opts.billing || createBilling({ config, fetchImpl: globalThis.fetch });
    // GitHub repositories through Sources. A test or a preview may hand its own client; nothing else reads
    // GitHub directly.
    const code = opts.code || createCode({
        config, fetchImpl: opts.sourcesFetchImpl || globalThis.fetch, tokenFetch: fetchImpl, now: opts.now || (() => Date.now()), log,
    });
    if (config.indexnow.key && !indexnow.enabled) {
        const key = config.indexnow.key;
        indexnow = { ...indexnow, enabled: true, keyFile(req, res, next) {
            if (typeof next === 'function' && (!req || !req.url || !new RegExp(`^/${key}\.txt/?$`).test(String(req.url).replace(/\?.*$/, '')))) return next();
            res.statusCode = 200; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('Cache-Control', 'public, max-age=3600'); return res.end(key);
        } };
    }
    const ctx = { config, s, keys, sso, principal, ai, actor, network, bench, report, compare, analysis, arenaStore, history, openapi, billing, chats, adult, adultAccount, characters, companionChats, groups, voice, sharing, accountData, accountSend, memory, notes, lorebooks, locker, noteTaker, indexnow, code, log };

    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', config.trustProxy);
    const release = require('openvibe-shared/release').createRelease({ service: 'exchange', root: path.join(__dirname, '..') });
    require('./render/layout').setRelease(release.release);
    const metrics = require('openvibe-shared/metrics').instrument(app, { service: 'exchange', release: release.release });
    app.locals.metrics = metrics.registry;
    ctx.telemetry = createHttpTelemetry({ service: 'exchange', sink: opts.telemetrySink || createPgTelemetrySink({ db: s.db, log }), skipPrefixes: ['/shared'], intervalMs: 60_000 });
    app.use(ctx.telemetry.middleware());
    // Request counting (openvibe-sdk analytics.forService): one bounded event per finished request to Network's
    // ingest, before the routes. Null, nothing mounted, without ANALYTICS_INGEST_URL, in a drill or half-configured.
    ctx.traffic = analytics.forService({
        service: 'OpenVibe.Exchange', baseUrl: config.baseUrl, networkUrl: config.networkInternalUrl,
        clientId: config.oauth.clientId, clientSecret: config.oauth.clientSecret, drill: config.drill, mounts: MOUNTS,
        ingestUrl: config.analytics.ingestUrl, visitorKey: config.analytics.visitorKey, log, ...(opts.fetchImpl ? { fetch: fetchImpl } : {}),
    });
    if (ctx.traffic) app.use(ctx.traffic);
    app.locals.ctx = ctx;

    const valkey = opts.valkey !== undefined ? opts.valkey : (config.valkey.url ? require('openvibe-sdk/valkey').createValkey({ url: config.valkey.url, prefix: config.valkey.prefix, log }) : null);
    ctx.valkey = valkey;

    app.use(contracts.http.middleware());
    app.use(helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'", "'unsafe-inline'", 'https://openvibe.network', 'https://static.cloudflareinsights.com'],
                styleSrc: ["'self'", "'unsafe-inline'", 'https://openvibe.network', 'https://fonts.googleapis.com', 'https://cdnjs.cloudflare.com'],
                fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com', 'https://cdnjs.cloudflare.com'],
                imgSrc: ["'self'", 'data:', 'https:', 'https://openvibe.network', 'https://openvibe.media', 'https://avatars.githubusercontent.com'],
                // The feed's preview videos (ov-home.js watchPreview, the menu's Feed): without media-src, default-src 'self' refused them (2026-11-20).
                mediaSrc: ["'self'", 'blob:', 'https:'],
                connectSrc: ["'self'", 'https://openvibe.network', 'https://openvibe.media', 'https://openvibe.chat', 'https://cloudflareinsights.com', 'https://openvibe.events', 'https://ai.openvibe.services'],
                frameSrc: ["'self'", 'https://openvibe.network', 'https://openvibe.chat'],
                frameAncestors: ["'none'"],
                objectSrc: ["'none'"],
                baseUri: ["'self'"],
                formAction: ["'self'", 'https://openvibe.network'],
            },
        },
        frameguard: { action: 'deny' },
        crossOriginEmbedderPolicy: false,
        crossOriginResourcePolicy: { policy: 'same-site' },
        referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }));
    app.use(cookieParser());

    // ── Machine endpoints ───────────────────────────────────
    app.get('/api/compute/prices', (_req, res) => res.set({
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Cache-Control': 'public, max-age=60',
    }).json(require('./compute-prices').book()));
    app.options('/api/compute/prices', (_req, res) => res.set({
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Max-Age': '86400',
    }).sendStatus(204));
    app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'openvibe-exchange', name: 'OpenVibe.Exchange', version: VERSION }));
    // IndexNow's key file (/<key>.txt), when a key is configured.
    // The key file whenever a key is set: openvibe-shared 4.466.0 (#815) silences pings under NODE_ENV=test and drills
    // (enabled false), but serving the file sends nothing.
    if (config.indexnow.key && indexnow.keyFile) { app.get(`/${config.indexnow.key}.txt`, indexnow.keyFile); app.use(indexnow.keyFile); }
    release.mount(app, { registry: metrics.registry });
    const readiness = createServiceReadiness({ s, config, release: release.release, valkey, sso });
    app.get('/api/ready', readiness.handler);

    // ── Who is asking (verified offline; refreshed when expired) ──
    app.use(sso.middleware());

    // ── Sign-in (OAuth2 + PKCE client of OpenVibe.Network) ──
    app.use('/auth/', rateLimit({ windowMs: 15 * 60_000, limit: 60, skip: (req) => req.path === '/me' || req.path === '/navbar-token', standardHeaders: true, legacyHeaders: false }));
    app.use('/auth', sso.routes());
    { const legal = require('openvibe-shared/legal');
    // Shared's legal template starts the navbar without links, so /terms and /privacy showed its fallback
    // (Home, My Account, Themes) instead of Exchange's own pages. Add Exchange's list to that init call.
    const navLinks = JSON.stringify(require('./render/layout').NAV);
    app.get(legal.PATHS, (req, res, next) => {
        const send = res.send.bind(res);
        res.send = (body) => send(String(body).replace('try{OpenVibeNavbar.init({service:', `try{OpenVibeNavbar.init({links:${navLinks},service:`));
        next();
    }, legal.handler({ id: 'exchange', service: 'exchange', host: 'openvibe.exchange', name: 'OpenVibe.Exchange', profile: 'ugc' })); }

    // ── OpenVibe.Events → this service (loopback only) ──────
    // Account export/deletion; the consumer reads the raw body itself, so it is mounted before any body parser.
    // nginx answers 404 for /internal/.
    app.use('/internal/events', accountData.consumer({
        secrets: config.events.secrets,
        send: accountSend,
        now: s.now,
        onEvent: async (ev) => `ignored:${ev.event_type}`,
    }));

    // ── Static assets (content-hashed ?v= → immutable) ──────
    app.use('/shared', require('openvibe-shared/serve').handler());
    // The operator console's stylesheets go out minified (server/render/minified-assets.js); the rest as on disk.
    app.use(require('./render/minified-assets').handler());
    app.use(express.static(PUBLIC_DIR, {
        index: false, redirect: false,
        setHeaders(res, filePath) {
            const rel = path.relative(PUBLIC_DIR, filePath).split(path.sep).join('/');
            const v = res.req && res.req.query && res.req.query.v;
            res.setHeader('Cache-Control', cache.assetHeaders(rel, { hashed: !!v && v === assetVersion(rel) }));
        },
    }));

    // ── /api/v1/<kind>/<id>/share — the one Share sheet's API (openvibe-sdk/share) ──
    // GET/PUT /api/v1/chat/:id/share, /character/:id/share, /arena-round/:id/share, and their requests and
    // transfers, plus GET /api/v1/share/people?name= and /api/v1/shared-with-me. Access is still decided by
    // canView on every read; the router only answers its own paths.
    {
        const shareApi = express.Router();
        shareApi.use(sharing.shares.router({
            service: 'exchange',
            authenticate: (req) => sharing.shareViewer(req.viewer),
            describe: sharing.describe,
        }));
        const SHARE_PATH = /^\/api\/v1\/(?:shared-with-me$|share\/people$|[^/]+\/[^/]+\/share(?:\/|$))/;
        app.use((req, res, next) => (SHARE_PATH.test(req.path) ? shareApi(req, res, next) : next()));
    }

    // Expire members and transfers and send queued share events/notifications. Unref'd: it never holds a test open.
    if (opts.startSharingWorker !== false) {
        const timer = setInterval(() => { sharing.work().catch(() => { /* logged inside */ }); }, 15_000);
        if (timer.unref) timer.unref();
        app.locals.sharingTimer = timer;
    }

    const arenaApi = express.Router();
    arenaApi.use(express.json({ limit:'64kb' }));
    arenaApi.use(principal.middleware);
    arenaApi.use((req,res,next) => {
        if (req.method !== 'GET' && (!req.headers.authorization || req.principal?.kind !== 'user')) return res.sendStatus(401);
        if (req.principal?.kind === 'user') req.viewer = req.principal;
        req.arenaApi = true;
        const path = req.path;
        req.url = path === '/rounds' ? (req.method === 'POST' ? '/arena/ask' : '/arena') : path.replace(/^\/rounds\//, '/arena/').replace(/\/votes$/, '/vote');
        next();
    });
    arenaApi.use(createArenaRoutes(ctx));
    app.use('/api/v1/arena', arenaApi);
    // "Was this written by an AI?" for openvibe.compare/ai/detect (server/detect): a person's token runs the judges.
    app.use('/api/v1/detect', require('./http/detect').createDetectRoutes({
        detector: require('./detect').createDetector({ ai, config, log }), principal, config,
    }));
    // Chat imports only the signed-in person's unsealed history. The service token must carry
    // the narrow export capability; Chat supplies the subject it just authenticated.
    app.get('/internal/exchange/chat/export', principal.middleware, async (req, res) => {
        const p = req.principal;
        const subject = String(req.get('x-ov-subject') || '');
        if (!p || p.kind !== 'app' || p.claims.sub !== 'svc:chat' || !p.claims.cap.includes('exchange.chat.export') || !/^usr_[0-9A-HJKMNP-TV-Z]{26}$/.test(subject))
            return res.status(403).json({ error: 'Chat export is unavailable to this caller' });
        const list = (await chats.list(subject, 200)).filter((c) => !c.sealed);
        const exported = await Promise.all(list.map(async (c) => {
            const full = await chats.get(subject, c.id);
            return { id: c.id, title: c.title, models: c.models, created_at: full.created_at, updated_at: c.updated_at,
                messages: (await chats.messages(subject, c.id)).map((m) => ({ role: m.role, model: m.model,
                    content: m.content, created_at: m.created_at, meta: m.meta })) };
        }));
        return res.set('Cache-Control', 'private, no-store').json({ count: exported.length, chats: exported });
    });

    // Talking to models moved to Chat. Carry an old model selection across the 301.
    app.use(/^\/chat(?:\/.*)?$/, (req, res) => {
        const ids = String(req.query.models || '').split(',').map((x) => x.replace(/@v[0-9]+$/i, ''))
            .filter((x) => x !== 'openvibe/auto' && /^[a-z0-9._/@:-]{2,256}$/i.test(x)).slice(0, 3);
        const suffix = ids.length ? `?models=${encodeURIComponent(ids.join(','))}` : '';
        return res.redirect(301, `https://openvibe.chat/vibe${suffix}`);
    });

    app.use('/api/v1/analysis', rateLimit({ windowMs: 60000, limit: Number(process.env.EXCHANGE_API_RATE_LIMIT_PER_MIN) || 120, standardHeaders: true, legacyHeaders: false }), require('./http/analysis').createAnalysisRoutes(ctx));

    app.get('/api/v1/search', rateLimit({ windowMs: 60000, limit: Number(process.env.EXCHANGE_API_RATE_LIMIT_PER_MIN) || 120, standardHeaders: true, legacyHeaders: false }), async (req, res, next) => {
        try {
            const { parseSearch, searchCatalog } = require('./model-search');
            const params = parseSearch(req.query);
            const [catalog, board] = await Promise.all([ai.catalog(), bench.board({ kind: params.ratingKind }).catch(() => ({ rows: [], unavailable: true }))]);
            if (catalog.unavailable) return res.status(503).set('Cache-Control', 'no-store').json({ error: 'catalog_unavailable' });
            const results = searchCatalog(catalog, board.rows || [], params);
            return res.set('Cache-Control', 'public, max-age=30').json({ q: params.q, count: results.length, results: results.slice(0, 100), quality_unavailable: Boolean(board.unavailable) });
        } catch (err) {
            if (err instanceof RangeError) return res.status(400).json({ error: 'bad_filter', detail: err.message });
            return next(err);
        }
    });

    // Registry rows stay discoverable when an offer is off; live offers enrich the same public row.
    const directoryRows = async () => {
        const [directory, catalog] = await Promise.all([ai.directory(), ai.catalog()]);
        if (directory.unavailable) return null;
        return require('./model-directory').withLiveCatalog(directory.models, catalog.models || []);
    };
    app.get('/api/v1/model-events', async (_req, res) => {
        const events = await ai.modelEvents();
        return events.unavailable ? res.status(503).json({ error: 'model_events_unavailable' })
            : res.set('Cache-Control', 'public, max-age=30').json(events);
    });
    // Exchange in the one feed (openvibe-shared/feed-source; Network reads every open site's list): new models, one card per
    // provider and sync.
    {
        const { createFeedSource, FEED_PATH } = require('openvibe-shared/feed-source');
        const { feedItems, ORIGIN } = require('./feed-items');
        app.get(FEED_PATH, createFeedSource({ site: 'exchange', siteName: 'Exchange', origin: ORIGIN, list: async ({ limit }) => {
            const events = await ai.modelEvents();
            return events.unavailable ? [] : feedItems(events.events, { limit });
        } }));
    }
    app.get('/api/v1/models', async (req, res) => {
        const rows = await directoryRows();
        if (!rows) return res.status(503).json({ error: 'directory_unavailable' });
        const models = require('./model-directory').select(rows, req.query);
        return res.set('Cache-Control', 'public, max-age=30').json({ count: models.length, models });
    });
    const modelDirectoryDetail = async (req, res) => {
        const rows = await directoryRows();
        if (!rows) return res.status(503).json({ error: 'directory_unavailable' });
        const id = (req.params.id || `${req.params.org}/${req.params.model}`).toLowerCase();
        const model = rows.find(m => m.id.toLowerCase() === id);
        return model ? res.set('Cache-Control', 'public, max-age=30').json({ model }) : res.status(404).json({ error: 'model_not_found' });
    };
    app.get('/api/v1/models/:id', modelDirectoryDetail);
    app.get('/api/v1/models/:org/:model', modelDirectoryDetail);

    // ── Compare's JSON API (openvibe.compare) ───────────────
    // Mounted before Exchange v1's catch-all, which answers 410 to everything else under /api/v1.
    app.use('/api/v1/compare', createCompareApi(ctx));

    // ── openvibe.compare, behind its own name ───────────────
    // The vhost for openvibe.compare proxies here with Host: openvibe.compare; every other Host passes through to
    // Exchange's own pages, so one process serves both names without either site's routes leaking into the other.
    app.use(createCompareSite(ctx));

    // ── What one run of a blueprint costs (agents.blueprint@1) ──
    // Mounted before Exchange v1's catch-all. The body is a blueprint (at most 200 KB); the answer is the price
    // through openvibe-sdk/agents/blueprint, from the person's choices or OpenVibe's public offers.
    app.use('/api/v1/estimate', rateLimit({ windowMs: 60000, limit: Number(process.env.EXCHANGE_API_RATE_LIMIT_PER_MIN) || 120, standardHeaders: true, legacyHeaders: false }), createEstimateRoutes(ctx));

    // ── Exchange v1's JSON API: gone ────────────────────────
    app.use(createCodeRoutes(ctx));
    app.use('/api/v1', (req, res) => {
        res.set('Cache-Control', 'public, max-age=86400');
        return contracts.http.sendProblem(res, 410, 'exchange.retired', {
            detail: 'Exchange v1 is retired. Its API was free and swap listings; the new Exchange is the network\'s AI: every model, one account. The public API is https://api.openvibe.exchange/v1 and the site is /api.',
            ctx: req.ov,
        });
    });
    app.use('/api', (req, res, next) => {
        // GET /api is the site's API page (http/pages.js), not a route of this catch-all.
        if (req.path === '/' && (req.method === 'GET' || req.method === 'HEAD')) return next();
        return contracts.http.sendProblem(res, 404, 'route.not_found', { detail: 'No such API route', ctx: req.ov });
    });

    // ── Pages ───────────────────────────────────────────────
    app.use(rateLimit({ windowMs: 60_000, limit: Number(process.env.EXCHANGE_RATE_LIMIT_PER_MIN) || 300, standardHeaders: true, legacyHeaders: false }));
    // ── Agent layer (openvibe-shared/agent-layer) ───────────
    // The manifest and the Markdown twins of the public pages. Gated to twin requests only, so a browser and a
    // page drawn for a signed-in person always reach the site's own routes; the twin renderer is always signed out.
    {
        const agentLayer = require('openvibe-shared/agent-layer');
        const agent = express.Router();
        agent.use((req, _res, next) => {
            const twinPath = req.path.endsWith('.md');
            const twinFormat = req.query.format === 'markdown';
            const twinAccept = !!(req.headers.accept && req.accepts(['html', 'text/markdown']) === 'text/markdown');
            if (req.path === '/.well-known/agent.json' || twinPath || twinFormat || twinAccept) return next();
            return next('router');
        });
        // The twins parse a query as the pages do (Express's own parser), so /models.md?… searches what /models?… does.
        agentLayer.mount(agent, { descriptor: require('./agent-descriptor'), render: require('./agent-pages').createAgentPages({ ...ctx, parseQuery: app.get('query parser fn') }).renderPublicPage });
        // A search the page refuses with 400 is refused by its twin too, in Markdown, never drawn as an empty 200 list.
        agent.use((err, req, res, next) => {
            if (!(err instanceof require('./public-pages').InvalidSearch)) return next(err);
            res.status(400).set({ 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': cache.htmlHeaders({ private: true }), Vary: 'Accept' });
            return res.end(req.method === 'HEAD' ? undefined : `# Invalid search\n\n${err.message}\n`);
        });
        app.use(agent);
    }
    app.get(['/arena', '/arena/*'], (req,res) => res.redirect(301, 'https://openvibe.report/ai' + req.originalUrl));
    app.get(['/sell', '/sell/*'], (_req,res) => res.redirect(301, 'https://openvibe.link'));
    app.get('/ai', (_req,res) => res.redirect(301, 'https://openvibe.report/ai/exchange'));
    // The companions routes come before the pages router: /companions, /c/... and /talk/...
    app.use(createCompanionRoutes(ctx));
    // The Arena and the rankings: /arena, /arena/:id and /rankings.
    app.use(createArenaRoutes(ctx));
    app.use(require('./http/dashboard').createDashboardRoutes(ctx));
    // Find on the search page (off unless EXCHANGE_FIND_ENABLED=true): Shared's find box posts here, exchange.find answers.
    app.use(require('./http/find').createFindRoutes({ config, fetchImpl: opts.aiFetchImpl || globalThis.fetch }));
    app.use(require('./http/search').createSearchRoutes(ctx));
    // Lists (12-04, Exa's Websets on AI's /v1/search/lists): find a list, each one checked, with your columns.
    app.use(require('./http/search-lists').createSearchListRoutes(ctx));
    app.use(require('./http/deep-dive').createDeepDiveRoutes(ctx));
    // The owner's console before the pages: the pages end in their Not found, so a console mounted after them was never
    // reached (every /console page answered "Nothing lives at", 11-13; the admin guide links to /console/providers).
    // Only /console reaches it: its owner check is for every request the router sees.
    const consoleRoutes = createConsoleRoutes({ ...ctx, fetchImpl });
    app.use((req, res, next) => (req.path === '/console' || req.path.startsWith('/console/') ? consoleRoutes(req, res, next) : next()));
    app.use(createPageRoutes(ctx));

    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, _next) => {
        log.error('[OpenVibe.Exchange]', err && err.message ? err.message.slice(0, 300) : err);
        if (res.headersSent) return;
        res.set('Cache-Control', cache.htmlHeaders({ private: true }));
        if (err && err.type === 'entity.parse.failed') return contracts.http.sendProblem(res, 400, 'request.malformed_json', { ctx: req.ov });
        if (err && err.type === 'entity.too.large') return req.path.startsWith('/api/') ? contracts.http.sendProblem(res, 413, 'request.too_large', { ctx: req.ov }) : res.status(413).type('text/plain').send('That request was too large.');
        if (req.path.startsWith('/api/')) return contracts.http.sendProblem(res, 500, 'internal.error', { detail: 'Internal error', ctx: req.ov });
        res.status(500).type('text/plain').send('Something went wrong on our side. Try again in a moment.');
    });

    return { app, ctx };
}

module.exports = { createApp };
