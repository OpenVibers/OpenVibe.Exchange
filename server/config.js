'use strict';

/**
 * OpenVibe.Exchange configuration. Every value comes from the environment (production:
 * /etc/openvibe/exchange.env, see .env.example). Only environment variable NAMES appear in code and docs; secrets
 * are never logged.
 *
 * load(env) is pure so tests can build a config without touching process.env.
 */
require('dotenv').config();
const trim = (s) => String(s || '').replace(/\/+$/, '');
const int = (v, def) => (Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : def);

function load(env = process.env) {
    const nodeEnv = env.NODE_ENV || 'development';
    const isProduction = nodeEnv === 'production';
    const port = int(env.PORT, 5150);
    const baseUrl = trim(env.BASE_URL || (isProduction ? 'https://openvibe.exchange' : `http://localhost:${port}`));
    const networkUrl = trim(env.OV_NETWORK_URL || 'https://openvibe.network');
    const aiUrl = trim(env.OV_AI_URL || (nodeEnv === 'test' ? 'http://127.0.0.1:9' : 'https://ai.openvibe.services'));

    return {
        service: 'exchange',
        port,
        host: env.HOST || '127.0.0.1',
        nodeEnv,
        isProduction,
        baseUrl,
        trustProxy: env.TRUST_PROXY != null ? Number(env.TRUST_PROXY) : 2,
        drill: env.EXCHANGE_DRILL === '1' || env.EXCHANGE_DRILL === 'true',
        limits: {
            minute: Math.max(1, int(env.EXCHANGE_LIMITS_MINUTE, 120)),
            hour: Math.max(1, int(env.EXCHANGE_LIMITS_HOUR, 3000)),
        },

        // PostgreSQL (ADR-035): DATABASE_URL serves (PgBouncer), DATABASE_DIRECT_URL migrates (owner role). In
        // development without DATABASE_URL an embedded PGlite database in data/pglite is used.
        db: { url: env.DATABASE_URL || '', directUrl: env.DATABASE_DIRECT_URL || '', pgliteDir: env.EXCHANGE_PGLITE_DIR || '' },
        valkey: { url: env.VALKEY_URL || '', prefix: env.VALKEY_PREFIX || 'ov:exchange:' },

        // OpenVibe.Network: SSO (OAuth2 authorization server with PKCE) and its JWKS.
        networkUrl,
        networkInternalUrl: trim(env.OV_NETWORK_INTERNAL_URL || 'http://127.0.0.1:4000'),
        networkIssuer: trim(env.OV_NETWORK_ISSUER || networkUrl),
        audience: env.EXCHANGE_AUDIENCE || 'openvibe.exchange',
        oauth: {
            clientId: env.OV_OAUTH_CLIENT_ID || 'exchange',
            clientSecret: env.OV_OAUTH_CLIENT_SECRET || '',
            redirectUri: env.OV_OAUTH_REDIRECT_URI || `${baseUrl}/auth/callback`,
            scope: 'profile',
            sessionAudience: env.OV_SESSION_AUDIENCE || 'openvibe.network',
        },
        cookies: { secure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProduction },

        // Analytics P1 collect (plan-analytics-1219): the SDK collector posts one bounded event per finished
        // request to Network's ingest with Exchange's own service token (network.analytics.ingest). Unset
        // ANALYTICS_INGEST_URL: off, nothing mounted or sent (analytics.forService in ./app.js).
        analytics: {
            ingestUrl: trim(env.ANALYTICS_INGEST_URL || ''),
            visitorKey: String(env.ANALYTICS_VISITOR_KEY || '').trim(),
        },

        // OpenVibe.Events → this service's account export/deletion route. The secret signs a delivery
        // (comma-separated for rotation, 32+ characters each); unset turns POST /internal/events off (503).
        events: {
            secrets: String(env.EXCHANGE_EVENTS_SECRET || '').split(',').map((x) => x.trim()).filter(Boolean),
            url: trim(env.EXCHANGE_EVENTS_URL || env.EVENTS_URL || ''),
            endpoint: env.EXCHANGE_EVENTS_ENDPOINT || '',
            intervalMs: Math.max(500, int(env.EXCHANGE_EVENTS_INTERVAL_MS, 5000)),
            scope: env.EXCHANGE_EVENTS_SCOPE || 'events.event.publish',
        },

        // OpenVibe.AI (server/ai.js): the public catalog and usage reads, and the chat runs this service makes
        // for a person. The token is the service's own client-credentials grant (ai.run.create, ns ai.complete);
        // the person's Network subject rides on the run as on_behalf_of, so their own allowance and limits apply.
        ai: {
            url: aiUrl,   // tests never reach production (11-28)
            audience: env.OV_AI_AUDIENCE || 'openvibe.ai',
            // Only what Network grants Exchange. Asking for ai.run.read too (#222) made Network refuse the whole token
            // (invalid_scope), so chat, Try it, presets and the deep dive's service calls failed; AI's deep-dive reads
            // accept ai.run.create.
            scope: env.OV_AI_SCOPE || 'ai.run.create',
            consoleScope: env.OV_AI_CONSOLE_SCOPE || 'ai.usage.read ai.workflow.manage ai.provider.manage',
            timeoutMs: Math.max(2000, int(env.EXCHANGE_AI_TIMEOUT_MS, 30_000)),
            // 11-15 (the owner: "It's specifically the search and deep dive which lags / freezes"): one engine's search
            // gives up after this, so a slow engine (or AI busy) costs seconds, not half a minute per engine.
            searchTimeoutMs: Math.max(2000, int(env.EXCHANGE_SEARCH_TIMEOUT_MS, 15_000)),
            // The last good answers from AI, kept on disk so a restarted Exchange starts warm (11-15: the pages waited
            // on AI after every deploy). Empty turns it off; tests leave it off.
            // The unit's StateDirectory (writable) by default; the code tree is read-only under ProtectSystem=strict.
            cacheFile: env.EXCHANGE_AI_CACHE_FILE != null ? String(env.EXCHANGE_AI_CACHE_FILE) : (env.NODE_ENV === 'test' ? '' : require('path').join(env.STATE_DIRECTORY ? String(env.STATE_DIRECTORY).split(':')[0] : require('path').join(process.cwd(), 'data'), 'ai-cache.json')),
            waitMs: Math.max(1000, int(env.EXCHANGE_AI_WAIT_MS, 25_000)),
        },

        // Find on the search page (server/http/find.js): Shared's find box posts to /search/find, which calls exchange.find
        // with the person's session. Off unless EXCHANGE_FIND_ENABLED=true. The origin that serves POST /v1/find is AI's
        // (the Exchange's public ingress does not route it yet); the time limit stays under nginx's 60 s on this site.
        find: {
            enabled: String(env.EXCHANGE_FIND_ENABLED || '').toLowerCase() === 'true',
            url: trim(env.EXCHANGE_FIND_URL || aiUrl),
            timeoutMs: Math.min(58_000, Math.max(5000, int(env.EXCHANGE_FIND_TIMEOUT_MS, 55_000))),
        },

        // OpenVibe.Search: web watches ("Watch for new results" on /search, plan AD.34 item 6) are saved there with the
        // person's own Network session, never a service token.
        searchService: { url: trim(env.OV_SEARCH_URL || 'https://search.openvibe.network'), timeoutMs: 10_000 },

        // OpenVibe.Sources (server/code.js): the GitHub repositories it keeps (source `github`, category
        // `code`) for /code and the public code API. The token is Exchange's own client-credentials grant
        // (sources.item.read); the read is over loopback and the public API caches it.
        sources: {
            url: trim(env.OV_SOURCES_URL || 'http://127.0.0.1:4720'),
            audience: env.OV_SOURCES_AUDIENCE || 'openvibe.sources',
            scope: env.OV_SOURCES_SCOPE || 'sources.item.read',
            timeoutMs: Math.max(2000, int(env.EXCHANGE_SOURCES_TIMEOUT_MS, 10_000)),
            reposCacheMs: Math.max(10_000, int(env.EXCHANGE_CODE_REPOS_CACHE_MS, 60_000)),
            searchCacheMs: Math.max(60_000, int(env.EXCHANGE_CODE_SEARCH_CACHE_MS, 600_000)),
            searchPerMinute: Math.max(1, int(env.EXCHANGE_CODE_SEARCH_PER_MIN, 20)),
        },

        // OpenVibe.Actor (server/actor.js): a companion or group turn is an Actor task of the signed-in
        // person — their own Bearer on the wire, their allowance. The wait bounds one page POST; a turn still
        // running then is reconciled on the next view.
        actor: {
            url: trim(env.OV_ACTOR_URL || 'https://openvibe.actor'),
            timeoutMs: Math.max(2000, int(env.EXCHANGE_ACTOR_TIMEOUT_MS, 15_000)),
            waitMs: Math.max(5000, int(env.EXCHANGE_ACTOR_WAIT_MS, 90_000)),
            pollMs: Math.max(500, int(env.EXCHANGE_ACTOR_POLL_MS, 2000)),
        },

        // OpenVibe.Billing (server/billing.js): only its public GET /api/v1/rates, for its own words on whether payments
        // are open. Tests never reach production.
        billing: {
            url: trim(env.OV_BILLING_URL || (nodeEnv === 'test' ? 'http://127.0.0.1:9' : 'https://billing.openvibe.network')),
            timeoutMs: Math.max(250, int(env.EXCHANGE_BILLING_TIMEOUT_MS, 3000)),
        },

        // OpenVibe.Report (server/report.js): the public AI performance rows behind a model's Measured panel, and a
        // signed-in person's own AI usage. A short timeout: Report is a read for the page, never a reason to wait.
        // Performance rows keep for five minutes; a person's rows are private and never cached.
        report: {
            url: trim(env.OV_REPORT_URL || 'https://openvibe.report'),
            timeoutMs: Math.max(250, int(env.EXCHANGE_REPORT_TIMEOUT_MS, 2000)),
            cacheMs: Math.max(10_000, int(env.EXCHANGE_REPORT_CACHE_MS, 300_000)),
        },

        // OpenVibe.Bench (server/bench.js): the Arena's rounds and each person's vote are a Bench
        // human_pairwise judgement, and the rankings read the board by task category. The token is this
        // service's own client-credentials grant (bench.round.create, bench.judgement.cast, bench.board.read).
        bench: {
            url: trim(env.OV_BENCH_URL || 'https://openvibe.compare'),
            audience: env.OV_BENCH_AUDIENCE || 'openvibe.bench',
            scope: env.OV_BENCH_SCOPE || 'bench.round.create bench.judgement.cast bench.board.read',
            timeoutMs: Math.max(2000, int(env.EXCHANGE_BENCH_TIMEOUT_MS, 15_000)),
        },

        // The Arena (/arena): one prompt, two models, one vote. A round is two runs on the person's own
        // allowance, and a vote is rate-limited per person so a ballot cannot be stuffed from one account.
        // "Was this written by an AI?" (server/detect): the panel's size, its models when named, its caps.
        detect: {
            perDay: Math.max(1, int(env.EXCHANGE_DETECT_PER_DAY, 30)),
            maxChars: Math.max(500, int(env.EXCHANGE_DETECT_MAX_CHARS, 12000)),
            panelSize: Math.max(1, Math.min(6, int(env.EXCHANGE_DETECT_PANEL_SIZE, 4))),
            panel: String(env.EXCHANGE_DETECT_PANEL || '').split(',').map((s) => s.trim()).filter(Boolean),
            maxPrice: Math.max(0.1, Number(env.EXCHANGE_DETECT_MAX_PRICE) || 8),
            maxCostPerJudge: Math.max(0.001, Number(env.EXCHANGE_DETECT_MAX_COST_PER_JUDGE) || 0.03),
        },
        arena: {
            perDay: Math.max(1, int(env.EXCHANGE_ARENA_PER_DAY, 10)),
            votesPerHour: Math.max(1, int(env.EXCHANGE_ARENA_VOTES_PER_HOUR, 30)),
            maxChars: Math.max(200, int(env.EXCHANGE_ARENA_MAX_CHARS, 2000)),
            maxTokens: Math.max(100, Math.min(4000, int(env.EXCHANGE_ARENA_MAX_TOKENS, 900))),
        },

        api: {
            publicUrl: trim(env.OV_EXCHANGE_API_URL || 'https://api.openvibe.exchange'),
            openapiUrl: trim(env.OV_EXCHANGE_OPENAPI_URL || 'https://api.openvibe.exchange/openapi.json'),
            openapiCacheMs: Math.max(60_000, int(env.EXCHANGE_OPENAPI_CACHE_MS, 600_000)),
            timeoutMs: Math.max(2000, int(env.EXCHANGE_OPENAPI_TIMEOUT_MS, 15_000)),
        },

        // /companions: the daily allowance a person's companion chats run on, and the free-use
        // price ceiling each answer stays under (a dearer model uses the person's own balance).
        companions: {
            perDay: Math.max(1, int(env.EXCHANGE_COMPANIONS_PER_DAY, 40)),
            maxCostUsd: Math.max(0.001, Number(env.EXCHANGE_COMPANIONS_MAX_COST_USD) || 0.05),
            // The memory notes (stage 3): how many tokens of notes may join a chat's context, how often the
            // cheap model takes notes, and which model takes them (the router's economy alias).
            memoryBudgetTokens: Math.max(100, int(env.EXCHANGE_COMPANIONS_MEMORY_BUDGET_TOKENS, 800)),
            notesEveryTurns: Math.max(1, int(env.EXCHANGE_COMPANIONS_NOTES_EVERY_TURNS, 4)),
            noteModel: String(env.EXCHANGE_COMPANIONS_NOTE_MODEL || 'openvibe/economy').slice(0, 120),
            // The lorebook entries (stage 4): how many tokens of entries may join a chat's context.
            lorebookBudgetTokens: Math.max(100, int(env.EXCHANGE_COMPANIONS_LOREBOOK_BUDGET_TOKENS, 1200)),
            // The images (step 6): off until an image provider is configured for this service. While the switch
            // is off no provider is ever called, and the route refuses with the reason.
            images: {
                enabled: String(env.EXCHANGE_COMPANIONS_IMAGES_ENABLED || '').toLowerCase() === 'true',
                provider: String(env.EXCHANGE_COMPANIONS_IMAGES_PROVIDER || '').slice(0, 60),
            },
        },

        // OpenVibe.Chat (server/companions/voice.js): the answers are read aloud in the character's own
        // voice. The call carries the person's own Network token, so the read-aloud is on their own allowance
        // and on Chat's per-person rate limit; no service token of ours is involved.
        tts: {
            url: trim(env.OV_CHAT_URL || 'https://openvibe.chat'),
            timeoutMs: Math.max(2000, int(env.EXCHANGE_TTS_TIMEOUT_MS, 20_000)),
        },

        // /chat: how many messages a signed-in person may send a day (each one may run up to three models).
        chat: {
            perDay: Math.max(1, int(env.EXCHANGE_CHAT_PER_DAY, 40)),
            models: Math.max(1, Math.min(3, int(env.EXCHANGE_CHAT_MODELS, 3))),
            maxChars: Math.max(200, int(env.EXCHANGE_CHAT_MAX_CHARS, 8000)),
        },

        // openvibe.compare (plan 297): the comparison site is served by this service behind its own name. The
        // host is what makes a request the compare site's; the API is also reachable on openvibe.exchange.
        compare: {
            host: String(env.COMPARE_HOST || 'openvibe.compare').toLowerCase(),
            baseUrl: trim(env.COMPARE_BASE_URL || 'https://openvibe.compare'),
        },

        // IndexNow (openvibe-shared/indexnow): a key makes search engines recrawl a page that appeared or
        // changed. Unset → off: nothing mounted, nothing sent.
        indexnow: { key: String(env.INDEXNOW_KEY || '').trim() },
    };
}

module.exports = { load };
