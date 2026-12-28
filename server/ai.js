'use strict';
/**
 * OpenVibe.AI, read from OpenVibe.Exchange.
 *
 *   catalog()    GET /api/v1/exchange/catalog     the models, offers, prices, speed and uptime (public)
 *   usage(days)  GET /api/v1/exchange/usage       requests, tokens and spend, by day, model and product (public)
 *   communityOffers()  GET /api/v1/community/offers  the live community offers (public): a pool says how many
 *                                                 machines serve it, never which ones
 *   chat({...})  POST /api/v1/runs                one ai.complete run, on behalf of the person, with this
 *                                                 service's token (ai.run.create, ns ai.complete)
 *                GET /api/v1/receipts/:id         cached input share for the answer's receipt (best effort)
 *   decisionModels()  GET /api/v1/decisions/models  the models that answer Decisions, their price and whether
 *                                                 they can answer now (public)
 *                GET /api/v1/ai-companies         each AI company work goes to, with its `says` sentence: what it
 *                                                 does with what you send (public). catalog()'s offers carry it
 *                                                 as `company_says` (withSays below).
 *
 * The catalog and usage reads are cached in this process, so a page view does not cost AI a request. When
 * AI cannot be reached the reads answer an empty catalog carrying `unavailable: true`: the pages say the
 * numbers are not available instead of showing stale ones as live.
 */
const { createServiceTokenClient } = require('openvibe-sdk/auth');
const { createCredentialsClient } = require('openvibe-sdk/credentials');
const { unknownFree } = require('./free-now');

const CATALOG_MS = 30_000;
const USAGE_MS = 60_000;
const COMMUNITY_MS = 30_000;
// The company list changes when a provider or its terms do: read once an hour, and a list older than a day is not
// used at all (a company's sentence is a privacy fact; a week-old one must not stand as today's).
const COMPANIES_MS = 3_600_000;
const COMPANIES_MAX_AGE_MS = 24 * 3_600_000;

async function jsonOf(res) {
    const text = await res.text();
    try { return text ? JSON.parse(text) : null; } catch (e) { return null; }
}

function createAi({ config, fetchImpl = globalThis.fetch, log = console, now = () => Date.now() }) {
    const tokens = config.oauth.clientSecret ? createServiceTokenClient({
        tokenUrl: `${config.networkInternalUrl}/oauth/token`,
        clientId: config.oauth.clientId, clientSecret: config.oauth.clientSecret,
        audience: config.ai.audience, scope: config.ai.scope, fetch: fetchImpl,
    }) : null;
    const adminTokens = config.oauth.clientSecret ? createServiceTokenClient({
        tokenUrl: `${config.networkInternalUrl}/oauth/token`,
        clientId: config.oauth.clientId, clientSecret: config.oauth.clientSecret,
        audience: config.ai.audience, scope: config.ai.consoleScope, fetch: fetchImpl,
    }) : null;

    const empty = (what) => ({ generated_at: new Date(now()).toISOString(), unavailable: true, count: 0, models: [], families: [], by_day: [], by_model: [], by_product: [], today: null, totals: null, what });
    let catalogHit = { at: 0, value: null };
    let directoryHit = { at: 0, value: null };
    let usageHit = new Map();
    let communityHit = { at: 0, value: null };
    let enginesHit = { at: 0, value: null };
    let searchDepthsHit = { at: 0, value: null };
    let creationsHit = { at: 0, value: null };
    let decisionsHit = { at: 0, value: null };
    let companiesHit = { at: 0, value: null };
    let companiesTriedAt = -Infinity;
    let warnedAt = 0;

    // Warm from disk (2026-11-15, the owner: "openvibe.exchange is failing to load": after a deploy restarted Exchange
    // while AI was restarting too, every page waited on AI). The last good answers are kept in config.ai.cacheFile and
    // read back at start, so the first page after a restart answers at once and refreshes behind it.
    const fs = require('fs');
    const path = require('path');
    const cacheFile = (config.ai && config.ai.cacheFile) || '';
    try {
        if (cacheFile && fs.existsSync(cacheFile)) {
            const kept = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
            const back = (h) => (h && h.value && Number.isFinite(Number(h.at)) ? { at: Number(h.at), value: h.value } : { at: 0, value: null });
            // A kept catalogue is this process's memory, not AI's word now: its free flags say nothing until AI answers
            // again (plan 376), so it is served unconfirmed (prices kept, free unknown) and refreshed on the first read.
            catalogHit = { ...back(kept.catalog), unconfirmed: true }; directoryHit = back(kept.directory); communityHit = back(kept.community); enginesHit = back(kept.engines); creationsHit = back(kept.creations); decisionsHit = back(kept.decisions); companiesHit = back(kept.companies);
            for (const [k, h] of Object.entries(kept.usage || {})) { const b = back(h); if (b.value) usageHit.set(k, b); }
        }
    } catch (err) { log.warn(`[exchange] the kept AI answers could not be read: ${String((err && err.message) || err).slice(0, 120)}`); }
    let saveTimer = null;
    let keepWarnedAt = -Infinity;
    const keep = () => {
        if (!cacheFile || saveTimer) return;
        saveTimer = setTimeout(() => {
            saveTimer = null;
            try {
                fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
                const body = JSON.stringify({ catalog: catalogHit, directory: directoryHit, community: communityHit, engines: enginesHit, creations: creationsHit, decisions: decisionsHit, companies: companiesHit, usage: Object.fromEntries(usageHit) });
                fs.writeFileSync(`${cacheFile}.tmp`, body);
                fs.renameSync(`${cacheFile}.tmp`, cacheFile);
            } catch (err) {
                // Once per ten minutes: a path that cannot be written fails on every save (every few seconds).
                if (now() - keepWarnedAt >= 600_000) { keepWarnedAt = now(); log.warn(`[exchange] the AI answers could not be kept: ${String((err && err.message) || err).slice(0, 120)}`); }
            }
        }, (config.ai && config.ai.keepMs) || 5000);
        if (saveTimer.unref) saveTimer.unref();
    };

    const warned = (what, err) => {
        if (now() - warnedAt < 60_000) return;
        warnedAt = now();
        log.warn(`[exchange] AI ${what} unavailable: ${String((err && err.message) || err).slice(0, 200)}`);
    };

    async function get(p, what) {
        const res = await fetchImpl(`${config.ai.url}${p}`, {
            headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(config.ai.timeoutMs),
        });
        const body = await jsonOf(res);
        if (!res.ok || !body) throw new Error(`${what}: HTTP ${res.status}`);
        return body;
    }

    /** Owner console calls to AI's JSON admin API. No HTML is fetched or relayed. */
    async function adminRequest(path, { method = 'GET', body = null, subject = null, role = null } = {}) {
        if (!adminTokens) throw Object.assign(new Error('AI console service credentials are not configured'), { status: 503 });
        const token = await adminTokens.getToken();
        const res = await fetchImpl(`${config.ai.url}${path}`, {
            method,
            headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, ...(subject ? { 'X-OV-Subject': String(subject) } : {}), ...(role ? { 'X-OV-Role': String(role) } : {}), ...(body == null ? {} : { 'Content-Type': 'application/json' }) },
            ...(body == null ? {} : { body: JSON.stringify(body) }),
            signal: AbortSignal.timeout(config.ai.timeoutMs),
        });
        const out = await jsonOf(res);
        if (!res.ok) throw Object.assign(new Error((out && (out.detail || out.title || out.error)) || `AI answered ${res.status}`), { status: res.status, code: out && out.code });
        return out || {};
    }

    // Stale while revalidating (11-14: the home took 27 s whenever its 30-second cache had run out, because the page
    // waited for AI): a read past its freshness answers with the last value at once and refreshes behind it, one fetch
    // at a time; only the very first read of a process waits. A value older than five minutes says stale: true.
    const inflight = new Map();
    const stale = (value) => ({ ...value, stale: true });
    // A stale catalog says nothing about now: its free flags are dropped, so no page claims or pauses free on it (plan 376).
    const staleCatalog = (value) => ({ ...unknownFree(value), stale: true });
    // A partial answer (no free_available: an older AI, or a copy without current availability) says nothing about
    // now either; its offers' free flags are dropped the same way.
    const knownFree = (body) => (typeof body.free_available === 'boolean' ? body : unknownFree(body));
    const refresh = (key, load) => {
        if (!inflight.has(key)) inflight.set(key, Promise.resolve().then(load).finally(() => inflight.delete(key)));
        return inflight.get(key);
    };
    // An unconfirmed hit (read back from disk, or its last refresh failed) is served with what may still be shown
    // (`unsure`: a catalogue's prices without its free flags) and refreshed on every read until AI answers again.
    const served = (hit, freshMs, key, load, staled = stale, unsure = (value) => value) => {
        if (!hit || !hit.value) return refresh(key, load);
        const age = now() - hit.at;
        if (age >= freshMs || hit.unconfirmed) refresh(key, load).catch(() => {});
        if (age > 5 * 60_000) return staled(hit.value);
        return hit.unconfirmed ? unsure(hit.value) : hit.value;
    };
    async function loadCatalog() {
        try {
            const body = knownFree(withDisplayNames(await get('/api/v1/exchange/catalog', 'catalog')));
            catalogHit = { at: now(), value: body };
            keep();
            return body;
        } catch (err) {
            warned('catalog', err);
            // A failed refresh leaves the last copy's prices for their five minutes, but not its free claim: the next
            // reads say free is unknown, not free and not paused, until AI answers again (plan 376).
            if (catalogHit.value) catalogHit = { ...catalogHit, unconfirmed: true };
            return catalogHit.value ? staleCatalog(catalogHit.value) : empty('catalog');
        }
    }
    // 2026-11-16: the catalog over another window (?window=24h, 30d, all; AI #627), one cached read per window. The
    // week is the catalog above, unchanged.
    const windowHits = new Map();
    async function loadWindow(window) {
        const hit = windowHits.get(window) || {};
        try {
            const body = knownFree(withDisplayNames(await get(`/api/v1/exchange/catalog?window=${encodeURIComponent(window)}`, 'catalog')));
            windowHits.set(window, { at: now(), value: body });
            return body;
        } catch (err) {
            warned('catalog', err);
            if (hit.value) windowHits.set(window, { ...hit, unconfirmed: true });
            return hit.value ? staleCatalog(hit.value) : empty('catalog');
        }
    }
    async function catalog(window = '7d') {
        const week = !window || window === '7d';
        const hit = week ? catalogHit : windowHits.get(window);
        // The company list never makes a page wait, not even the catalog's first read (12-23: a cold start with the
        // list hung waited the whole AI timeout, 30 s, for a catalog that had answered): its read starts beside the
        // catalog's, and the page uses the list it has once the catalog is there.
        refreshCompanies();
        const c = await (week
            ? served(catalogHit, CATALOG_MS, 'catalog', loadCatalog, staleCatalog, unknownFree)
            : served(hit, CATALOG_MS, `catalog:${window}`, () => loadWindow(window), staleCatalog, unknownFree));
        return withSays(c, companyList());
    }

    // 12-28 (after OpenVibe.AI #1240): the models a key calls at no cost now, as AI's own public list says them
    // (GET /v1/models?available=1, no key: `free: true` on each). The pages name the first call's model from this,
    // never from a fixed id. Kept a minute; a failed read, or a copy older than five minutes, is unknown, so no page
    // calls a model free on an old answer.
    // The list never holds a page (#680): every page reads it, and a page waits for it FREE_WAIT_MS at most, then says
    // it was not read while the read lands behind it for the next page (a catalog kept from disk answers at once, and
    // this must not make the same page wait AI's whole timeout). A failed read is tried again after a minute, not on
    // every page: AI limits its keyless list per address, and all of Exchange's reads come from one.
    const FREE_UNKNOWN = Object.freeze({ known: false, ids: [] });
    const FREE_ID = /^[a-z0-9][a-z0-9._-]*\/[A-Za-z0-9][\w.:@-]*$/;
    const FREE_WAIT_MS = Number.isFinite(Number(config.ai && config.ai.freeWaitMs)) ? Number(config.ai.freeWaitMs) : 1500;
    let freeHit = { at: 0, value: null };
    let freeFailedAt = -Infinity;
    async function loadFreeModels() {
        try {
            const body = await get('/v1/models?available=1', 'models');
            if (!Array.isArray(body.data)) throw new Error('models: no data list');
            const ids = body.data.filter((m) => m && m.free === true && m.availability === 'available' && (m.type || 'chat') === 'chat' && FREE_ID.test(String(m.id || ''))).map((m) => m.id);
            freeHit = { at: now(), value: Object.freeze({ known: true, ids: Object.freeze(ids) }) };
            freeFailedAt = -Infinity;
            return freeHit.value;
        } catch (err) {
            warned('models', err);
            freeFailedAt = now();
            if (freeHit.value) freeHit = { ...freeHit, unconfirmed: true };
            return FREE_UNKNOWN;
        }
    }
    async function freeModels() {
        const t = now();
        const kept = freeHit.value && !freeHit.unconfirmed ? freeHit.value : null;
        const age = t - freeHit.at;
        if (kept && age < 60_000) return kept;
        if (t - freeFailedAt < 60_000) return FREE_UNKNOWN;
        const read = refresh('free-models', loadFreeModels);
        // Past its minute but within five, the last good copy answers while the read runs behind it.
        if (kept && age <= 5 * 60_000) { read.catch(() => {}); return kept; }
        let timer = null;
        const late = new Promise((resolve) => { timer = setTimeout(() => resolve(FREE_UNKNOWN), FREE_WAIT_MS); });
        try { return await Promise.race([read.catch(() => FREE_UNKNOWN), late]); } finally { clearTimeout(timer); }
    }

    /** Reads the company list again when it is due: an hour after the last good read, a minute after a failed one. */
    function refreshCompanies() {
        // A failed read is tried again after a minute, not on every page (an AI without the list answers 404).
        if ((!companiesHit.value || now() - companiesHit.at >= COMPANIES_MS) && now() - companiesTriedAt >= 60_000) {
            companiesTriedAt = now();
            refresh('companies', loadCompanies).catch(() => null);
        }
    }
    /** The last good company list (null when none was read, or the one read is over a day old). */
    function companyList() {
        return companiesHit.value && now() - companiesHit.at <= COMPANIES_MAX_AGE_MS ? companiesHit.value.companies : null;
    }
    async function loadCompanies() {
        try {
            const body = await get('/api/v1/ai-companies', 'company list');
            if (!Array.isArray(body.companies)) throw new Error('invalid company list');
            companiesHit = { at: now(), value: { companies: body.companies } };
            keep();
        } catch (err) { warned('company list', err); }
    }

    async function directory() { return served(directoryHit, CATALOG_MS, 'directory', loadDirectory); }
    async function loadDirectory() {
        try {
            const body = await get('/api/v1/exchange/directory', 'model directory');
            if (!Array.isArray(body.models)) throw new Error('invalid model directory');
            let spots = [];
            try {
                const spotted = await get('/api/v1/exchange/spotted', 'spotted models');
                spots = Array.isArray(spotted.models) ? spotted.models : [];
            } catch { /* The listed directory works while the spotting service is unavailable. */ }
            const listed = new Set(body.models.map(m => m.id));
            const models = [...body.models, ...spots.filter(m => !listed.has(m.id)).map(m => ({
                id: m.id, provider: m.provider, model: m.model, name: m.name, status: 'spotted',
                routing_enabled: false, first_seen_at: m.first_seen_at, updated_at: m.last_seen_at,
                source: m.sources?.[0]?.url || null, sources: m.sources || [], price: {},
            }))];
            const value = { ...body, models, count: models.length };
            directoryHit = { at: now(), value };
            keep();
            return value;
        } catch (err) {
            warned('model directory', err);
            if (directoryHit.value) return { ...directoryHit.value, stale: true };
            return { unavailable: true, models: [] };
        }
    }

    async function modelEvents() {
        try {
            const body = await get('/api/v1/exchange/model-events', 'model events');
            if (!Array.isArray(body.events)) throw new Error('invalid model events');
            return body;
        } catch (err) { warned('model events', err); return { unavailable: true, count: 0, events: [] }; }
    }

    /** AI's search engines (GET /api/v1/exchange/search/engines, public): ids, kinds, prices, availability. */
    // Kept as { engines } (served() marks a stale value by spreading it, which an array would not survive).
    /**
     * What each search depth really cost and took lately (AI's GET /api/v1/exchange/search/depths, plan AD.34 item 5).
     * Never waited for: the page draws with what is known, and a stale answer is refreshed behind it.
     */
    function searchDepths() {
        if (!searchDepthsHit.at || now() - searchDepthsHit.at > 60_000) {
            searchDepthsHit = { at: now(), value: searchDepthsHit.value };
            get('/api/v1/exchange/search/depths', 'search depths')
                .then((body) => { searchDepthsHit = { at: now(), value: Array.isArray(body && body.depths) ? body.depths : [] }; })
                .catch((err) => warned('search depths', err));
        }
        return searchDepthsHit.value || [];
    }
    async function searchEngines() { const v = await served(enginesHit, CATALOG_MS, 'engines', loadEngines); return v && Array.isArray(v.engines) ? v.engines : []; }
    async function loadEngines() {
        try {
            const body = await get('/api/v1/exchange/search/engines', 'search engines');
            const value = { engines: Array.isArray(body.engines) ? body.engines : [] };
            enginesHit = { at: now(), value };
            keep();
            return value;
        } catch (err) {
            warned('search engines', err);
            return enginesHit.value || { engines: [] };
        }
    }

    /** What AI can make (GET /api/v1/creations on AI, ai.creation-list@1): public, cached with the catalogue. */
    async function creations() { return served(creationsHit, CATALOG_MS, 'creations', loadCreations); }
    async function loadCreations() {
        try {
            const body = await get('/api/v1/creations', 'creations');
            if (!Array.isArray(body.creations)) throw new Error('invalid creation catalogue');
            const value = {
                generated_at: body.generated_at || new Date(now()).toISOString(),
                count: body.creations.length,
                creations: body.creations,
            };
            creationsHit = { at: now(), value };
            keep();
            return value;
        } catch (err) {
            warned('creations', err);
            if (creationsHit.value) return { ...creationsHit.value, stale: true };
            return { unavailable: true, generated_at: new Date(now()).toISOString(), count: 0, creations: [] };
        }
    }

    /**
     * The models that answer Decisions (GET /api/v1/decisions/models on AI): public, cached with the catalogue. The
     * /decisions page reads Google's price from here instead of writing it in the code. AI unreachable answers the
     * last good list (stale past five minutes) or `unavailable: true` with no models: never an invented price.
     */
    async function decisionModels() { return served(decisionsHit, CATALOG_MS, 'decisions', loadDecisionModels); }
    async function loadDecisionModels() {
        try {
            const body = await get('/api/v1/decisions/models', 'decision models');
            if (!Array.isArray(body.models)) throw new Error('invalid decision model list');
            const value = { generated_at: body.generated_at || new Date(now()).toISOString(), models: body.models };
            decisionsHit = { at: now(), value };
            keep();
            return value;
        } catch (err) {
            warned('decision models', err);
            if (decisionsHit.value) return { ...decisionsHit.value, stale: true };
            return { unavailable: true, generated_at: new Date(now()).toISOString(), models: [] };
        }
    }

    async function usage(days = 30) {
        const key = String(days);
        const load = async () => {
            try {
                const body = await get(`/api/v1/exchange/usage?days=${encodeURIComponent(days)}`, 'usage');
                usageHit.set(key, { at: now(), value: body });
                if (usageHit.size > 8) usageHit.delete(usageHit.keys().next().value);
                keep();
                return body;
            } catch (err) {
                warned('usage', err);
                const last = usageHit.get(key);
                return last ? { ...last.value, stale: true } : empty('usage');
            }
        };
        return served(usageHit.get(key), USAGE_MS, `usage:${key}`, load);
    }

    /**
     * The live community offers, as AI lets anyone read them: a pool's `pool` names its members only by stable
     * pseudonym and its count, so the public card shows "Community pool (N machines)" and never a machine.
     */
    async function communityOffers() { return served(communityHit, COMMUNITY_MS, 'community', loadCommunity); }
    async function loadCommunity() {
        try {
            const body = await get('/api/v1/community/offers', 'community offers');
            const value = { generated_at: body.generated_at || new Date(now()).toISOString(), offers: Array.isArray(body.offers) ? body.offers : [] };
            communityHit = { at: now(), value };
            keep();
            return value;
        } catch (err) {
            warned('community offers', err);
            if (communityHit.value) return { ...communityHit.value, stale: true };
            return { generated_at: new Date(now()).toISOString(), unavailable: true, offers: [] };
        }
    }

    /** One completion, as the person: the run's quota and free allowance are theirs (on_behalf_of). */
    /**
     * clientIp: the person's own address (req.ip behind the proxy). AI judges a person's trust tier by the network they
     * come from, and Exchange's own server is a hosting address, so without it every person here was "new" (11-16, the
     * gaps log). AI takes X-OV-Client-IP from a first-party service only (AI_FIRST_PARTY_SERVICES: exchange).
     */
    async function chat({ model, messages, temperature = null, maxTokens = 1024, subject, signal = null, policy = null, preset = null, max_cost_usd = null, clientIp = null }) {
        if (!tokens) throw Object.assign(new Error('AI is not configured for this service'), { code: 'ai.not_configured', status: 503 });
        const token = await tokens.getToken();
        const body = {
            workflow: 'ai.complete',
            input: {
                messages,
                ...(model ? { model: String(model).slice(0, 256) } : {}),
                ...(temperature != null ? { temperature: Number(temperature) } : {}),
                ...(maxTokens ? { max_tokens: Math.max(1, Math.min(16000, Number(maxTokens) || 1024)) } : {}),
                ...(max_cost_usd != null ? { max_cost_usd: Number(max_cost_usd) } : {}),
            },
            ...(subject ? { on_behalf_of: { type: 'user', id: String(subject) } } : {}),
            options: {
                cache: 'none',
                ...(policy ? { policy: String(policy).slice(0, 40) } : {}),
                ...(preset ? { preset: { name: String(preset).slice(0, 120), ...(policy ? { policy: String(policy).slice(0, 40) } : {}) } } : {}),
            },
        };
        const res = await fetchImpl(`${config.ai.url}/api/v1/runs?wait=${config.ai.waitMs}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}`, ...clientIpHeader(clientIp) },
            body: JSON.stringify(body),
            signal: signal || AbortSignal.timeout(config.ai.timeoutMs),
        });
        const out = await jsonOf(res);
        const run = out && out.run ? out.run : null;
        if (!res.ok || !run) {
            const err = new Error((out && (out.detail || out.title)) || `AI answered ${res.status}`);
            err.code = (out && out.code) || 'ai.failed';
            err.status = res.status;
            throw err;
        }
        if (run.status === 'failed' || run.status === 'cancelled') {
            const err = new Error((run.error && (run.error.detail || run.error.code)) || `the run ${run.status}`);
            err.code = (run.error && run.error.code) || 'run.failed';
            err.status = 502;
            throw err;
        }
        if (!['succeeded', 'cached'].includes(run.status)) {
            const err = new Error('the model is still answering; open the chat again in a moment');
            err.code = 'run.pending';
            err.status = 504;
            throw err;
        }
        // AI's run summary has total tokens; its per-run receipt has the cached input count. Read it with the
        // same caller token, and leave the answer usable if an older AI or a slow receipt store cannot serve it.
        let cachedTokens = null;
        let cachedInputPercent = null;
        if (run.id) {
            try {
                const receiptId = `rcpt_${String(run.id).replace(/^run_/, '')}`;
                const receiptRes = await fetchImpl(`${config.ai.url}/api/v1/receipts/${encodeURIComponent(receiptId)}`, {
                    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
                    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(3000)]) : AbortSignal.timeout(3000),
                });
                if (receiptRes.ok) {
                    const receipt = (await jsonOf(receiptRes) || {}).receipt;
                    if (receipt && receipt.run_id === run.id) {
                        const input = Number(receipt.usage && receipt.usage.tokens_in);
                        const cached = Number(receipt.usage && receipt.usage.tokens_cached);
                        if (Number.isFinite(input) && input > 0 && Number.isFinite(cached) && cached >= 0) {
                            cachedTokens = Math.min(cached, input);
                            cachedInputPercent = Math.round(100 * cachedTokens / input);
                        }
                    }
                }
            } catch { /* The receipt is optional for the answer. */ }
        }
        const choice = run.output && Array.isArray(run.output.choices) ? run.output.choices[0] : null;
        const content = choice && choice.message && typeof choice.message.content === 'string' ? choice.message.content : '';
        const usage = run.usage || null;
        const started = run.started_at ? Date.parse(run.started_at) : NaN;
        const finished = run.finished_at ? Date.parse(run.finished_at) : NaN;
        const explain = run.explain || null;
        const why = explain && typeof explain === 'object'
            ? (Array.isArray(explain.reasons) && explain.reasons.length ? explain.reasons.slice(0, 4).map(String)
                : (explain.selected || explain.policy || explain.objective || null))
            : null;
        // The privacy label the router put on the run's own explain (server/exchange/privacy.js in AI): Private,
        // Anonymized or Community, with the facts behind it. The answer shows it beside the receipt.
        const privacy = explain && typeof explain === 'object' && explain.privacy && typeof explain.privacy === 'object' ? explain.privacy : null;
        return {
            content,
            model: (run.output && run.output.model) || (run.provenance && run.provenance.model) || null,
            provider: (run.provenance && run.provenance.provider) || null,
            run_id: run.id,
            cost_usd: usage ? usage.cost_usd : null,
            usage,
            tokens_in: usage ? usage.tokens_in || 0 : 0,
            tokens_out: usage ? usage.tokens_out || 0 : 0,
            tokens_cached: cachedTokens,
            cached_input_percent: cachedInputPercent,
            latency_ms: Number.isFinite(started) && Number.isFinite(finished) && finished >= started ? finished - started : null,
            why: why == null ? null : (Array.isArray(why) ? why : [String(why)]),
            privacy: privacy ? privacy.label || null : null,
            privacy_detail: privacy,
            // What the answering company does with what was sent, in its own words, where the label is Anonymized:
            // read now, beside the answer, so a receipt keeps the sentence of the day it answered (answerSays).
            company_says: answerSays(catalogHit.value, companyList(), { provider: run.provenance && run.provenance.provider, model: run.provenance && run.provenance.model, detail: privacy }),
            preset: explain && explain.preset && explain.preset.name ? String(explain.preset.name) : null,
            // The router's whole explanation, as AI recorded it on the run (objective, selected, reasons, every
            // candidate with its cost, latency and excluded reason). /why draws it; nothing else re-derives it.
            explain: explain && typeof explain === 'object' ? explain : null,
        };
    }

    /** The presets saved for a person on AI (GET /api/v1/presets), or null when the read fails. */
    async function presetsFor(subject) {
        if (!tokens || !subject) return null;
        try {
            const token = await tokens.getToken();
            const res = await fetchImpl(`${config.ai.url}/api/v1/presets?on_behalf_of=${encodeURIComponent(subject)}`, {
                headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(config.ai.timeoutMs),
            });
            const body = await jsonOf(res);
            return res.ok && body && Array.isArray(body.presets) ? body.presets : null;
        } catch (err) {
            warned('presets', err);
            return null;
        }
    }

    /** The developer projects the person owns (Network's GET /api/v1/projects), as ids; [] when it cannot be read. */
    async function ownedProjects(token, subject) {
        if (!token || !subject) return [];
        try {
            const res = await fetchImpl(`${config.networkUrl}/api/v1/projects`, {
                headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(config.ai.timeoutMs),
            });
            const body = await jsonOf(res);
            const projects = res.ok && body && Array.isArray(body.projects) ? body.projects : [];
            // Only the person's own projects: a shared one may carry other members' traffic.
            return projects.filter((p) => p && p.id && p.owner && p.owner.id === subject).map((p) => String(p.id));
        } catch (err) {
            warned('projects', err);
            return [];
        }
    }

    /**
     * The strict-privacy switch on a person's keys: their "default" preset in AI makes every request that names no
     * preset private, and turning it off deletes it. The keys are their projects' keys too, so the same preset is
     * written on each project they own; a project that cannot be written is counted, never hidden.
     */
    async function setKeyPrivacy(subject, on, { networkToken = null } = {}) {
        if (!tokens || !subject) throw Object.assign(new Error('AI is not configured for this service'), { code: 'ai.not_configured', status: 503 });
        const token = await tokens.getToken();
        const targets = [{ type: 'user', id: String(subject) }];
        for (const id of await ownedProjects(networkToken, subject)) targets.push({ type: 'project', id });
        let written = 0;
        const failed = [];
        for (const target of targets) {
            const res = await fetchImpl(`${config.ai.url}/api/v1/presets${on ? '' : '/default'}`, {
                method: on ? 'POST' : 'DELETE',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ on_behalf_of: target, ...(on ? { name: 'default', policy: { data_policy: 'private', community: false } } : {}) }),
                signal: AbortSignal.timeout(config.ai.timeoutMs),
            });
            const body = await jsonOf(res);
            if (res.ok) { written += 1; continue; }
            if (!on && res.status === 404) { written += 1; continue; }   // nothing to remove: the switch is off
            const err = new Error((body && (body.detail || body.title)) || `AI answered ${res.status}`);
            err.code = (body && body.code) || 'ai.failed';
            err.status = res.status;
            if (target.type === 'user') throw err;   // the person's own preset is the switch: a failure is not hidden
            failed.push(target.id);
        }
        return { on: Boolean(on), projects: targets.length - 1, projects_set: Math.max(0, written - 1), projects_failed: failed };
    }

    // ── your own endpoint (the Exchange remake, build order 7) ────────────────
    // The public status is on AI's Exchange read API; everything per person is on AI's own endpoint API,
    // called with the person's Network token (never the service token: an endpoint spends their Balance).
    async function ownCall(method, p, { token = null, body = undefined } = {}) {
        const headers = { Accept: 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        let res;
        try {
            res = await fetchImpl(`${config.ai.url}${p}`, {
                method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
                signal: AbortSignal.timeout(config.ai.timeoutMs),
            });
        } catch (err) {
            throw Object.assign(new Error('OpenVibe.AI is unreachable right now'), { code: 'ai.unavailable', status: 503 });
        }
        const out = await jsonOf(res);
        if (!res.ok) {
            const err = new Error((out && (out.detail || out.title)) || `AI answered ${res.status}`);
            err.code = (out && out.code) || 'ai.failed';
            err.status = res.status;
            throw err;
        }
        return out || {};
    }
    async function gpuQuote(model, strategy = 'cheapest') { return ownCall('GET', `/api/v1/exchange/gpu-quotes/${encodeURIComponent(model)}?strategy=${encodeURIComponent(strategy)}`); }
    async function ownStatus() { return ownCall('GET', '/api/v1/exchange/endpoints'); }
    async function ownList(token) { return ownCall('GET', '/api/v1/own-endpoints', { token }); }
    async function ownCreate(token, body) { return ownCall('POST', '/api/v1/own-endpoints', { token, body }); }
    async function ownStop(token, id) { return ownCall('POST', `/api/v1/own-endpoints/${encodeURIComponent(id)}/stop`, { token }); }

    /**
     * Deep dives (AI workflow design.deep_dive, server/deep-dive/): Exchange calls AI as the service, for the
     * signed-in person (on_behalf_of), and shows the run, its live steps and its report. The price is AI's own
     * answer (GET /api/v1/deep-dives/depths), never a number copied into this site; the shot bytes come back
     * through AI because the screenshots are private to the run's owner.
     */
    // Per kind: research (the general deep dive, pages read) and design (sites captured, OpenVibe.Design's).
    const depthsHit = { research: { at: 0, value: null }, design: { at: 0, value: null } };
    async function deepDiveDepths(kind = 'research') {
        const k = kind === 'design' ? 'design' : 'research';
        const hit = depthsHit[k];
        if (hit.value && now() - hit.at < CATALOG_MS) return hit.value;
        try {
            const body = await get(`/api/v1/deep-dives/depths${k === 'research' ? '?kind=research' : ''}`);
            const value = { kind: body.kind || k, depths: Array.isArray(body.depths) ? body.depths : [], capture: body.capture || null };
            depthsHit[k] = { at: now(), value };
            return value;
        } catch (err) { warned('deep dive depths', err); return hit.value || { depths: [], unavailable: true }; }
    }
    async function deepDiveCall(method, path, { body = undefined } = {}) {
        if (!tokens) throw Object.assign(new Error('AI is not configured for this service'), { code: 'ai.not_configured', status: 503 });
        const token = await tokens.getToken();
        let res;
        try {
            res = await fetchImpl(`${config.ai.url}${path}`, {
                method,
                headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
                ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
                signal: AbortSignal.timeout(Math.max(config.ai.timeoutMs, 30000)),
            });
        } catch (err) {
            throw Object.assign(new Error('OpenVibe.AI is unreachable right now'), { code: 'ai.unavailable', status: 503 });
        }
        const out = await jsonOf(res);
        if (!res.ok) throw Object.assign(new Error((out && (out.detail || out.title)) || `AI answered ${res.status}`), { status: res.status, code: out && out.code });
        return out || {};
    }
    async function deepDiveCreate({ question, depth, sites = [], subject, kind = 'research' }) {
        return deepDiveCall('POST', '/api/v1/deep-dives', { body: {
            question, depth, kind: kind === 'design' ? 'design' : 'research', ...(sites.length ? { sites } : {}),
            ...(subject ? { on_behalf_of: { type: 'user', id: subject } } : {}),
        } });
    }
    async function deepDiveGet(id) { return deepDiveCall('GET', `/api/v1/deep-dives/${encodeURIComponent(id)}`); }
    /** The person's own deep dives (both kinds), newest first: AI lists the caller's (Exchange's), filtered to them here. */
    async function deepDiveList(subject, { limit = 20 } = {}) {
        const out = await deepDiveCall('GET', `/api/v1/deep-dives?limit=100`);
        return (out.deep_dives || []).filter((d) => d.owner && d.owner.type === 'user' && d.owner.id === subject).slice(0, limit);
    }
    async function deepDiveState(id) { return deepDiveCall('GET', `/api/v1/deep-dives/${encodeURIComponent(id)}/state`); }
    async function deepDiveSites(id, { add = [], drop = [], start = false } = {}) {
        return deepDiveCall('POST', `/api/v1/deep-dives/${encodeURIComponent(id)}/sites`, { body: { ...(add.length ? { add } : {}), ...(drop.length ? { drop } : {}), ...(start ? { start: true } : {}) } });
    }
    async function deepDiveCancel(id) { return deepDiveCall('POST', `/api/v1/deep-dives/${encodeURIComponent(id)}/cancel`, { body: {} }); }
    async function deepDiveShot(id, shot) {
        if (!tokens) throw Object.assign(new Error('AI is not configured for this service'), { code: 'ai.not_configured', status: 503 });
        const token = await tokens.getToken();
        const res = await fetchImpl(`${config.ai.url}/api/v1/deep-dives/${encodeURIComponent(id)}/shots/${encodeURIComponent(shot)}`, {
            headers: { Authorization: `Bearer ${token}`, Accept: 'image/png' }, signal: AbortSignal.timeout(config.ai.timeoutMs),
        });
        if (!res.ok) throw Object.assign(new Error(`AI answered ${res.status}`), { status: res.status, code: 'deep_dive.shot_not_found' });
        return { buffer: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get('content-type') || 'image/png' };
    }

    /** The person's own AI credentials: pass only their signed Network session, never the Exchange service token. */
    async function meRequest(token, path, { method = 'GET', body = undefined, timeoutMs = null } = {}) {
        if (!token && path !== '/api/v1/tasks' && !path.startsWith('/api/v1/choices?')) throw Object.assign(new Error('Sign in is required'), { status: 401 });
        const headers = { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), Origin: config.baseUrl };
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        const res = await fetchImpl(`${config.ai.url}${path}`, {
            method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(Number(timeoutMs) > 0 ? Number(timeoutMs) : config.ai.timeoutMs),
        });
        const out = await jsonOf(res);
        if (!res.ok) throw Object.assign(new Error((out && (out.detail || out.title)) || `AI answered ${res.status}`), { status: res.status, code: out && out.code });
        return out || {};
    }
    /**
     * A streamed search v2 call (stream: true) on the person's own session: each Server-Sent Event goes to onEvent(name,
     * data) as it arrives. A refusal before the stream opens throws like meRequest; the stream's own `error` event is
     * handed to onEvent like any other.
     */
    async function meStream(token, path, { body, timeoutMs = null, onEvent, signal = null } = {}) {
        if (!token) throw Object.assign(new Error('Sign in is required'), { status: 401 });
        const timeout = AbortSignal.timeout(Number(timeoutMs) > 0 ? Number(timeoutMs) : config.ai.timeoutMs);
        const res = await fetchImpl(`${config.ai.url}${path}`, {
            method: 'POST',
            headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Origin: config.baseUrl },
            body: JSON.stringify(body),
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        if (!res.ok || !/^text\/event-stream/.test(res.headers.get('content-type') || '')) {
            const out = await jsonOf(res);
            // An AI that does not stream yet answers the whole search at once: that is the end of the stream.
            if (res.ok && out && Array.isArray(out.results)) { onEvent('done', out); return; }
            throw Object.assign(new Error((out && (out.detail || out.title)) || `AI answered ${res.status}`), { status: res.ok ? 502 : res.status, code: out && out.code });
        }
        const decoder = new TextDecoder();
        let buffer = '';
        const flush = (block) => {
            const event = (block.match(/^event: ?(.*)$/m) || [])[1] || 'message';
            const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.replace(/^data: ?/, '')).join('\n');
            if (!data) return;
            let value = null;
            try { value = JSON.parse(data); } catch { return; }
            onEvent(event, value);
        };
        for await (const chunk of res.body) {
            buffer += decoder.decode(chunk, { stream: true });
            let at;
            while ((at = buffer.indexOf('\n\n')) !== -1) { flush(buffer.slice(0, at)); buffer = buffer.slice(at + 2); }
        }
        if (buffer.trim()) flush(buffer);
    }
    function credentialsFor(token) {
        const client = { json: ({ method, path, body }) => meRequest(token, path, { method, body }) };
        return createCredentialsClient(client, { baseUrl: config.ai.url });
    }

    return { catalog, freeModels, directory, creations, decisionModels, modelEvents, searchEngines, searchDepths, usage, communityOffers, chat, presetsFor, setKeyPrivacy, ownedProjects, gpuQuote, ownStatus, ownList, ownCreate, ownStop, adminRequest, meRequest, meStream, credentialsFor, deepDiveDepths, deepDiveCreate, deepDiveGet, deepDiveList, deepDiveState, deepDiveSites, deepDiveCancel, deepDiveShot, configured: Boolean(tokens) };
}

/**
 * OpenAI's models arrive named by their API ids ("gpt-5-nano") while every other family has a display name
 * ("DeepSeek V4 Pro"). Say them the way OpenAI does ("GPT-5 nano", "GPT-4.1 mini", "GPT-4o mini"); the id stays the id.
 */
function displayName(name) {
    const m = /^gpt-([0-9][0-9a-z.]*)((?:-[a-z0-9]+)*)$/i.exec(String(name || ''));
    if (!m) return name;
    const rest = m[2] ? ' ' + m[2].slice(1).split('-').join(' ') : '';
    return `GPT-${m[1]}${rest}`;
}

function withDisplayNames(body) {
    if (!body || !Array.isArray(body.models)) return body;
    return { ...body, models: body.models.map((m) => (m && typeof m.name === 'string' ? { ...m, name: displayName(m.name) } : m)) };
}

/**
 * The catalog with each offer's company sentence (AI's GET /api/v1/ai-companies `says`, e.g. "Keeps what you send for
 * 30 days, and does not train on it.") as `company_says`. A community machine is never matched (its line is the
 * community one). No list, or no company of that name, leaves the offer without one: the page then says it was not
 * read, never a sentence of another company.
 *
 * An offer is matched to the company AI's list names for it. AI names that company from the same upstream the catalog
 * shows (OpenVibe.AI server/companies.js companyOf): its own name for a few upstream keys (Gemini is "Google"), else
 * the upstream's name without a trailing "(…)" ("OpenRouter (the last fallback)" is OpenRouter). The catalog's offer
 * carries that upstream's key (`provider`) and name (`provider_name`), so the company is made here the same way
 * (12-23: matched by `provider_name` alone, every Google, Mistral and fallback offer said "not read yet" though its
 * company's line was there). A key AI names that is missing here falls back to the upstream's name, as AI's does.
 *
 * A line that promises more than the offer's own policy says now is not used (12-23: the list is kept an hour, a day
 * when AI fails, the catalog thirty seconds; a company that began to train on what it is sent still said "does not
 * train on it" beside "may train"): it trains while the line says it does not, keeps while the line says it keeps
 * nothing, keeps longer than the line's days, or keeps it in another place than the line names.
 */
const COMPANY_OF_KEY = {
    gemini: 'Google', google: 'Google', 'gemini-tts': 'Google', 'google-tts': 'Google', cloudflare: 'Cloudflare',
    polly: 'Amazon', meta: 'Meta', nebius: 'Nebius', mistral: 'Mistral AI',
};
const RESERVED_COMPANY_IDS = new Set(['own', 'community', 'unnamed']);
const companySlug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const plainName = (name) => String(name).replace(/\s*\([^)]*\)\s*$/, '').trim() || String(name);
function companyIdOf(name) {
    const id = companySlug(name).slice(0, 80).replace(/-+$/, '');
    if (!id) return null;
    return RESERVED_COMPANY_IDS.has(id) ? `${id}-provider` : id;
}
function companyNameOf(o) {
    const key = typeof o.provider === 'string' ? o.provider : '';
    if (Object.prototype.hasOwnProperty.call(COMPANY_OF_KEY, key)) return COMPANY_OF_KEY[key];
    return plainName(o.provider_name.trim());
}
function promisesMore(line, policy) {
    if (!policy || typeof policy !== 'object') return false;
    const trains = line.trains && line.trains.answer;
    const keeps = line.keeps && line.keeps.answer;
    const lineDays = line.keeps && Number.isFinite(line.keeps.days) ? line.keeps.days : null;
    const days = Number.isFinite(policy.retention_days) ? policy.retention_days : null;
    if (policy.trains === true && trains === 'no') return true;
    if (keeps === 'no' && ((days != null && days > 0) || policy.retention === 'limited' || policy.retention === 'standard')) return true;
    if (keeps === 'yes' && lineDays != null && days != null && days > lineDays) return true;
    if (typeof line.region === 'string' && line.region && typeof policy.region === 'string' && policy.region && line.region !== policy.region) return true;
    return false;
}
/** A lookup from AI's list: the company line of one catalog offer (null for a community machine, or a company not on it). */
function linesOf(list) {
    const byName = new Map();
    const byId = new Map();
    for (const c of list) {
        if (!c || typeof c.company !== 'string' || typeof c.says !== 'string' || !c.says.trim() || c.says.length > 400) continue;
        if (RESERVED_COMPANY_IDS.has(c.id)) continue;
        const line = { says: c.says.trim(), keeps: c.keeps, trains: c.trains, region: c.region };
        byName.set(c.company.trim().toLowerCase(), line);
        if (typeof c.id === 'string' && c.id) byId.set(c.id, line);
    }
    return (o) => {
        if (!o || o.trust === 'community' || typeof o.provider_name !== 'string' || !o.provider_name.trim()) return null;
        const name = companyNameOf(o);
        return byName.get(name.toLowerCase()) || byId.get(companyIdOf(name)) || null;
    };
}
/**
 * Does a company line promise more than the run that answered declared? The run's own label (its explain's `privacy`,
 * AI's server/exchange/privacy.js: retention none|limited|standard, training true|false, region) is the fact of that
 * answer; the line may say "keeps nothing" or "does not train" only when the run itself said so, and never names
 * another place than the run's.
 */
function promisesMoreThanRun(line, d) {
    if (!d || typeof d !== 'object') return true;
    if (line.trains && line.trains.answer === 'no' && d.training !== false) return true;
    if (line.keeps && line.keeps.answer === 'no' && d.retention !== 'none') return true;
    if (typeof line.region === 'string' && line.region && typeof d.region === 'string' && d.region && line.region !== d.region) return true;
    return false;
}
/**
 * The company sentence for one answer's receipt (12-24, the owner: the receipt said "Anonymized"): the line of the
 * company whose offer answered, matched as the offers are (withSays), from the catalog and list this process holds.
 * The run names the provider key and model that answered (provenance); the offer of that key and model in the catalog
 * gives the company. No catalog, no list, no offer of that key (a person's own key `byo:`, a community machine, the
 * pooled `shared` key the catalog shows under its upstream), or two offers of it that disagree: null, and the receipt
 * says it was not read. A line that promises more than the offer's policy or the run's own label is not used.
 */
function answerSays(body, list, { provider, model, detail } = {}) {
    if (!body || !Array.isArray(body.models) || !Array.isArray(list) || !list.length) return null;
    if (typeof provider !== 'string' || !provider || !detail || detail.label !== 'anonymized') return null;
    const offers = body.models.flatMap((m) => (m && Array.isArray(m.offers) ? m.offers : [])).filter((o) => o && o.provider === provider);
    const exact = offers.filter((o) => typeof model === 'string' && o.model === model);
    const lineOf = linesOf(list);
    const said = new Set();
    for (const o of exact.length ? exact : offers) {
        const line = lineOf(o);
        if (!line || promisesMore(line, o.data_policy) || promisesMoreThanRun(line, detail)) return null;
        said.add(line.says);
    }
    return said.size === 1 ? [...said][0] : null;
}
const joined = new WeakMap();
function withSays(body, list) {
    if (!body || !Array.isArray(body.models) || !Array.isArray(list) || !list.length) return body;
    const memo = joined.get(body);
    if (memo && memo.list === list) return memo.out;
    const lineOf = linesOf(list);
    const saysOf = (o) => {
        const line = lineOf(o);
        return line && !promisesMore(line, o.data_policy) ? line.says : null;
    };
    const out = {
        ...body,
        models: body.models.map((m) => (m && Array.isArray(m.offers)
            ? { ...m, offers: m.offers.map((o) => { const says = saysOf(o); return says ? { ...o, company_says: says } : o; }) }
            : m)),
    };
    joined.set(body, { list, out });
    return out;
}

/** The person's address for AI's trust tier, only when it is a well-formed IPv4 or IPv6 address (never a forwarded list). */
function clientIpHeader(ip) {
    const v = String(ip || '').trim().replace(/^::ffff:/, '');
    if (!v || v.length > 45 || !/^[0-9a-fA-F:.]+$/.test(v) || v === '127.0.0.1' || v === '::1') return {};
    return { 'X-OV-Client-IP': v };
}

module.exports = { answerSays, clientIpHeader, createAi, displayName, withSays };
