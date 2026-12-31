'use strict';
const express = require('express');
const views = require('../views/search');
const accuracyView = require('../views/search-accuracy');
const searchAccuracy = require('../search-accuracy');
const { raw, esc } = require('../render/html');
const { send } = require('../render/layout');
const { sameOrigin } = require('./principal');
const { findHead, PATH: FIND_PATH } = require('./find');
const { localeOf, searchLimits, confirmsLocale, unconfirmed, watchUnavailable } = require('../search-locale');
const localeChoice = (source, kind) => {
    const locale = localeOf(source);
    if (kind !== 'web' && Object.keys(locale).length) throw new Error('Region and language are for web search.');
    return locale;
};
const localeNotice = (err) => `${err.message} Nothing was searched and nothing was charged.`;
function checkedLocale(source, kind) {
    try { return { locale: localeChoice(source, kind), error: '' }; }
    catch (err) { return { locale: {}, error: localeNotice(err) }; }
}

const FILTERS = {
    web: ['freshness', 'safe_search'],
    images: ['license', 'commercial', 'format', 'orientation', 'size', 'color', 'after', 'type', 'safe_search'],
    icons: ['set', 'style', 'license', 'format'],
};
const one = (value, max = 80) => String(value == null ? '' : value).slice(0, max);
const capOf = (value) => {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6) / 1e6 : null;
};
function filterBody(body, kind) {
    const out = localeChoice(body, kind);
    for (const key of FILTERS[kind] || []) {
        const value = body[key];
        if (value == null || value === '' || value === 'false') continue;
        if (key === 'commercial') out.commercial = true;
        else if (key === 'safe_search') out.safe_search = 'strict';
        else out[key] = one(value);
    }
    return out;
}
// Search v2 (AI #669; the owner, 11-20: depth you can set, several searches at once, deduplicated, sourced answers).
const DEPTHS = ['instant', 'fast', 'standard', 'deep'];
// How long the page waits for each depth: a deep search reads pages and asks a model twice.
const DEPTH_WAIT_MS = { instant: 15_000, fast: 20_000, standard: 45_000, deep: 55_000 };   // under nginx's 60 s on openvibe.exchange; the API host gives 120 s
const listOf = (value, max, re) => String(value == null ? '' : value).split(/[\s,]+/).map((x) => x.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '')).filter((x) => x && re.test(x)).slice(0, max);
const SITE = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** The page's form as a search v2 request (web only): depth, the answer, more searches, sites in and out, a date. */
// The time limits the page offers, in seconds (search v2's max_time_ms).
const TIME_LIMITS = [5, 15, 30];
// A depth's steps the page can change (search v2's steps): the field, the request's name, and the values offered.
// The second round's field is `second_round`, never `second`: `second` is the compare form's second engine, and one name
// for both made the browser post both values (`brave,` after a switch to Compare, so nothing ran).
const STEPS = [['rewrites', 'rewrites', [0, 1, 2, 3]], ['second_round', 'second_round', [0, 2, 3]], ['pages', 'pages_read', [0, 3, 6, 10]]];
/** The steps the person changed, as search v2's `steps`, or null when every one is the depth's own. */
function stepsOf(source) {
    const out = {};
    for (const [field, name, values] of STEPS) {
        const raw = source && source[field];
        if (raw == null || raw === '') continue;
        const n = Number(raw);
        if (values.includes(n)) out[name] = n;
    }
    return Object.keys(out).length ? out : null;
}
const yes = (x) => x === 'true' || x === 'on' || x === '1' || x === true;
// Exa's fields on search v2 (AI #725, 12-04): the kinds of page a search can aim at, and the form's lines as lists.
const CATEGORIES = ['news', 'tech_news', 'research', 'company', 'people', 'code', 'financial', 'pdf', 'security', 'personal_site', 'podcast'];
const linesOf = (value, max, len) => String(value == null ? '' : value).split(/\r?\n/).map((x) => x.trim()).filter(Boolean).map((x) => x.slice(0, len)).slice(0, max);
/** A page's address as the person typed it: https added when they left it out; nothing that is not a web page. */
function pageOf(value) {
    let v = String(value == null ? '' : value).trim().slice(0, 2000);
    if (!v) return null;
    if (!/^[a-z]+:\/\//i.test(v)) v = `https://${v}`;
    try { const u = new URL(v); return u.protocol === 'https:' && /\./.test(u.hostname) ? u.href : null; } catch { return null; }
}
/** The form's yes-or-no questions (one per line) as search v2's decisions. */
function decisionsOf(value) {
    const lines = linesOf(value, 10, 1000);
    return lines.length ? { questions: Object.fromEntries(lines.map((x, i) => [`q${i + 1}`, { type: 'yes_no', instructions: x }])) } : null;
}
function v2Body(body, filters) {
    const depth = DEPTHS.includes(body.depth) ? body.depth : 'fast';
    const more = String(body.more || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).map((x) => x.slice(0, 500)).slice(0, 5);
    const include = listOf(body.include, 20, SITE), exclude = listOf(body.exclude, 20, SITE);
    // Real calendar dates only (2026-02-30 is not a date), and an inverted range drops BOTH ends:
    // keeping `from` alone would silently narrow an impossible range into a one-sided one.
    const realDate = (v) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) return null;
        const [y, m, d] = String(v).split('-').map(Number);
        const dt = new Date(Date.UTC(y, m - 1, d));
        return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? String(v) : null;
    };
    let from = realDate(body.from);
    let to = realDate(body.to);
    if (from && to && to < from) { from = null; to = null; }
    const must = linesOf(body.must, 5, 100), mustNot = linesOf(body.mustnot, 5, 100);
    const similar = pageOf(body.similar);
    const objective = String(body.objective || '').trim().slice(0, 1000);
    const decisions = decisionsOf(body.decide);
    const named = body.engine || body.first;
    const engine = named && named !== 'auto' ? one(named) : null;
    return {
        q: one(body.q, 500), depth, ...searchLimits({ ...body, limit: depth === 'deep' ? 15 : 10 }),
        ...(body.answer === 'true' || body.answer === 'on' || body.answer === '1' ? { output: 'answer' } : {}),
        ...(more.length ? { queries: more } : {}), ...(include.length ? { include_domains: include } : {}),
        ...(exclude.length ? { exclude_domains: exclude } : {}), ...(from ? { from } : {}),
        ...(engine ? { engines: [engine] } : {}), ...filters,
        ...(yes(body.free_only) ? { free_only: true } : {}),
        ...(TIME_LIMITS.includes(Number(body.time_limit)) ? { max_time_ms: Number(body.time_limit) * 1000 } : {}),
        ...(stepsOf(body) ? { steps: stepsOf(body) } : {}),
        ...(CATEGORIES.includes(body.category) ? { category: body.category } : {}),
        ...(yes(body.highlights) ? { highlights: true } : {}), ...(yes(body.summary) ? { summary: true } : {}),
        ...(to ? { to } : {}),
        ...(must.length ? { include_text: must } : {}), ...(mustNot.length ? { exclude_text: mustNot } : {}),
        ...(similar ? { similar_to: similar } : {}), ...(objective ? { objective } : {}), ...(decisions ? { decisions } : {}),
    };
}
/**
 * One engine by default; compare is explicit and runs two or three distinct engines.
 * A named pick is kept when AI lists it for this kind and it can run: available, or bring-your-own-key (the person's
 * own saved key makes it run even though AI marks it unavailable for everyone else). A pick AI does not list for
 * this kind, or one that is not set up, is refused and said in `notice`; it is never quietly swapped for other
 * engines (which would run on the person's allowance). When AI's engine list could not be read, no named pick can
 * be checked: `blocked` is set and nothing is searched.
 */
function selectedEngines(body, engines, kind) {
    const mode = body.mode === 'compare' ? 'compare' : 'single';
    const list = Array.isArray(engines) ? engines : [];
    const meta = (id) => list.find((e) => e.id === id && Array.isArray(e.kinds) && e.kinds.includes(kind));
    const usable = (id) => { const e = meta(id); return Boolean(e && (e.available !== false || e.byok)); };
    const reason = (id) => (meta(id) ? `${id} is not set up yet` : `${id} does not serve this kind of search`);
    const picks = mode === 'single'
        ? [one(body.engine || body.first)].filter((x) => x && x !== 'auto')
        : [...new Set([body.first, body.second, body.third].map((x) => one(x)).filter((x) => x && x !== 'auto'))];
    if (picks.length && !list.length) {
        return { mode, engines: mode === 'single' ? ['auto'] : [], blocked: true,
            notice: 'The list of engines could not be read from OpenVibe.AI just now, so your chosen engine could not be checked. Nothing was searched and nothing was charged. Try again in a moment, or choose Auto.' };
    }
    const kept = picks.filter((id) => usable(id));
    const refused = picks.filter((id) => !usable(id));
    const notice = refused.length ? `Not searched: ${refused.map(reason).join('; ')}.` : '';
    if (mode === 'single') {
        if (refused.length) return { mode, engines: ['auto'], blocked: true, notice: `${notice} Nothing was searched; choose another engine, or Auto.` };
        return { mode, engines: [picks[0] || 'auto'] };
    }
    const chosen = kept.slice(0, 3);
    // Defaults only when nothing was picked at all: refused picks are never replaced behind the person's back.
    if (!picks.length) chosen.push(...list.filter((e) => Array.isArray(e.kinds) && e.kinds.includes(kind) && e.available !== false).slice(0, 3).map((e) => e.id));
    return { mode, engines: chosen, ...(notice ? { notice } : {}) };
}
/** The engines a built payload may actually carry: the selected ones, or none for auto (the v2 default).
 * Compare is gated too: the payload's own list (from the form's first pick) must never carry an engine the
 * selection refused (unavailable, wrong kind, unknown) — on the ordinary and the streamed path alike. */
function payloadEngines(payload, chosen) {
    if (!chosen) return payload;
    if (chosen.mode === 'single') {
        if (chosen.engines[0] === 'auto') delete payload.engines; else payload.engines = chosen.engines;
    } else if (chosen.mode === 'compare') payload.engines = chosen.engines;
    return payload;
}
function why(err) {
    const status = err && err.status;
    if (status === 401 || status === 403) return 'Your sign-in could not search. Sign out and in again.';
    if (status === 429) return 'Too many searches this minute, or the key cap cannot cover this search. Try again shortly.';
    if (status === 422) return (err && err.message) || 'This engine does not take this kind of search or cannot honour a filter.';
    if (status === 503) return (err && err.message) || 'No configured engine serves this search within its price and freshness limits.';
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) return 'This engine took too long, so it was stopped. Try again, or choose another engine.';
    return 'This engine did not answer. Try again, or choose another engine.';
}
/**
 * Runs a single search once, or an explicit comparison sequentially against one combined cap. Sequential
 * calls are deliberate: the remaining cap is passed to each call, so the total can never exceed it.
 */
async function runSearch({ ai, token, body, kind, engines = [], timeoutMs = null }) {
    const chosen = selectedEngines(body, engines, kind);
    const cap = capOf(body.max_cost_usd);
    const checked = checkedLocale(body, kind);
    if (checked.error) return { mode: chosen.mode, engines: chosen.engines, cap, spent: 0, results: [], multi: null, note: checked.error, invalidLocale: true };
    const locale = checked.locale;
    const limited = Object.keys(locale).length > 0;
    if (chosen.blocked) return { mode: chosen.mode, engines: chosen.engines, cap, spent: 0, results: [], multi: null, note: chosen.notice };
    // Free engines only is search v2's, and AI's v2 is web only: a picture or icon search cannot be held to it. Asked for
    // anyway (the switch stays in the form when the kind changes), nothing runs rather than a search that may charge.
    if (kind !== 'web' && yes(body.free_only)) {
        return { mode: chosen.mode, engines: chosen.engines, cap, spent: 0, results: [], multi: null,
            note: `Free engines only is for web search; ${kind === 'images' ? 'a picture' : 'an icon'} search cannot be held to it. Nothing was searched and nothing was charged. Search again to use the engines chosen here.` };
    }
    const filters = filterBody(body, kind);
    // A web search on the page is one search v2 call: its engines side by side, merged, and an answer when asked.
    // Compare stays what it was: two or three engines, each its own list, to see how they differ.
    if (kind === 'web' && chosen.mode === 'single') {
        const payload = payloadEngines(v2Body(body, filters), chosen);
        if (cap != null) payload.max_cost_usd = cap;
        try {
            const multi = await ai.meRequest(token, '/v1/search', { method: 'POST', body: payload, timeoutMs: Math.max(timeoutMs || 0, DEPTH_WAIT_MS[payload.depth]) });
            const spent = Number(multi.receipt?.cost_usd) || 0;
            if (!confirmsLocale(multi.receipt, locale)) return { mode: 'single', engines: chosen.engines, cap, spent, results: [], multi: null, depth: payload.depth, note: unconfirmed };
            return { mode: 'single', engines: chosen.engines, cap, spent, results: [], multi, depth: payload.depth, note: '' };
        } catch (err) {
            console.warn('[exchange] search v2', payload.depth, err && err.status, err && err.code, (err && err.message) || '');
            return { mode: 'single', engines: chosen.engines, cap, spent: 0, results: [], multi: null, depth: payload.depth, note: why(err) };
        }
    }
    const results = [];
    let spent = 0;
    let note = '';
    if (chosen.mode === 'compare' && chosen.engines.length < 2) {
        note = [chosen.notice, 'Choose two or three engines to compare. One engine is the default, with one cap.'].filter(Boolean).join(' ');
        return { mode: chosen.mode, engines: chosen.engines, cap, spent, results, note };
    }
    for (const engine of chosen.engines) {
        const remaining = cap == null ? null : Math.max(0, Math.round((cap - spent) * 1e6) / 1e6);
        if (chosen.mode === 'compare' && remaining != null && spent > 0 && remaining <= 0) {
            results.push({ engine, meta: engines.find((e) => e.id === engine) || null, error: 'The one combined cap is spent; this engine was not called.' });
            continue;
        }
        // Free engines only (web) is a search v2 field, so AI answers with its v2 handler, which reads `engines` and runs
        // Auto when that list is absent: each column names its one engine there, or every column would be Auto's.
        // A constrained column uses v2's single-engine depth because its receipt confirms locale.
        const payload = kind === 'web' && (yes(body.free_only) || limited)
            ? { q: one(body.q, 500), engines: [engine], limit: 6, ...filters, ...(limited ? { depth: 'instant' } : {}), ...(yes(body.free_only) ? { free_only: true } : {}) }
            : { q: one(body.q, 500), engine, limit: 6, ...filters };
        if (remaining != null) payload.max_cost_usd = remaining;
        try {
            const out = await ai.meRequest(token, '/v1/search' + (kind === 'web' ? '' : '/' + kind), { method: 'POST', body: payload, ...(timeoutMs ? { timeoutMs } : {}) });
            spent = Math.round((spent + (Number(out.receipt?.cost_usd) || 0)) * 1e6) / 1e6;
            if (!confirmsLocale(out.receipt, locale)) { results.push({ engine, error: unconfirmed }); continue; }
            const actual = out.receipt?.engine || engine;
            results.push({ engine, meta: engines.find((e) => e.id === actual) || engines.find((e) => e.id === engine) || null, ...out });
        } catch (err) {
            console.warn('[exchange] search', engine, kind, err && err.status, err && err.code, (err && err.message) || '');
            results.push({ engine, meta: engines.find((e) => e.id === engine) || null, error: why(err) });
        }
    }
    if (cap != null && spent > cap + 1e-9) note = 'A provider may already have billed a timed-out attempt; the combined cap is a limit, not a promise about a failed call.';
    note = [chosen.notice, note].filter(Boolean).join(' ');
    return { mode: chosen.mode, engines: chosen.engines, cap, spent, results, note };
}

/**
 * A web search streamed to the page (plan AD.34 item 4, the owner: "faster responses … dynamic loading"): the page's
 * script posts the form here and gets Server-Sent Events of ready HTML, rendered by the same views as the full page:
 * `html` { live, code? } each time the list grows (round one, the merged list, the passages) or the answer arrives,
 * then `done` with the final view, or `failed` with the reason in words. Without the script the form posts to /search
 * as before.
 */
async function streamSearch({ ai, token, body, engines, apiBase, dive, write, signal = null }) {
    const checked = checkedLocale(body, body.kind || 'web');
    if (checked.error) { write('failed', { live: views.liveBlock({ q: one(body.q, 500), kind: 'web', dive, out: `<p class="xs-note">${esc(checked.error)}</p>` }) }); return; }
    const locale = checked.locale;
    const limited = Object.keys(locale).length > 0;
    const filters = filterBody(body, 'web');
    const chosen = selectedEngines(body, engines, 'web');
    // A pick that cannot be honoured (unknown, not set up, or AI's list unreadable) is said, and nothing runs.
    if (chosen.blocked) { write('failed', { live: views.liveBlock({ q: one(body.q, 500), kind: 'web', dive, out: `<p class="xs-note">${esc(chosen.notice)}</p>` }) }); return; }
    const payload = { ...payloadEngines(v2Body(body, filters), chosen), stream: true };
    const cap = capOf(body.max_cost_usd);
    if (cap != null) payload.max_cost_usd = cap;
    const wantsAnswer = payload.output === 'answer';
    const reads = payload.depth === 'standard' || payload.depth === 'deep';
    const live = (out) => views.liveBlock({ q: payload.q, kind: 'web', dive, out });
    const code = views.codeCard(payload.q, payload.depth === 'instant' ? 'fast' : payload.depth, wantsAnswer, apiBase, locale);
    const state = { results: [], answer: undefined, queries: {} };
    const asked = String(body.decide || '');
    const pendingWords = (stage) => {
        if (stage === 'first') return 'searching the question from other angles';
        if (stage === 'merged' && payload.depth === 'deep') return 'planning a second round';
        if ((stage === 'merged' || stage === 'second_round') && reads) return 'reading the top pages';
        return wantsAnswer ? 'writing the answer' : 'finishing';
    };
    write('html', { live: live(views.multiResults({ results: [] }, engines, { pending: `searching ${payload.depth === 'instant' ? 'one engine' : 'several engines at once'}`, answering: wantsAnswer })), code });
    let ended = false;
    try {
        await ai.meStream(token, '/v1/search', {
            body: payload, timeoutMs: DEPTH_WAIT_MS[payload.depth], signal,
            onEvent: (event, data) => {
                if (event === 'started' && data && typeof data.id === 'string') {
                    // The search's id, so the page's Stop ends it (POST /search/stop) and still gets what it found.
                    write('started', { id: data.id });
                } else if (limited && ['results', 'answer', 'decisions'].includes(event)) {
                    // The final receipt is the first evidence that the upstream honoured these limits.
                    return;
                } else if (event === 'results' && data && Array.isArray(data.results)) {
                    state.results = data.results;
                    if (data.queries) state.queries = { ...state.queries, ...data.queries };
                    write('html', { live: live(views.multiResults(state, engines, { pending: pendingWords(data.stage), answering: wantsAnswer, asked })) });
                } else if (event === 'answer' && data) {
                    state.answer = data.answer || null;
                    // Why there is none (AI #995), so the line said while the search finishes is the step that failed.
                    state.no_answer = !state.answer && data.no_answer ? data.no_answer : undefined;
                    write('html', { live: live(views.multiResults(state, engines, { pending: 'finishing', answering: false, asked })) });
                } else if (event === 'decisions' && data) {
                    state.decisions = data.decisions || null;
                    write('html', { live: live(views.multiResults(state, engines, { pending: 'finishing', answering: wantsAnswer && state.answer === undefined, asked })) });
                } else if (event === 'done' && data) {
                    ended = true;
                    const stopped = data.receipt && data.receipt.stopped;
                    const spent = Number(data.receipt && data.receipt.cost_usd) || 0;
                    if (!confirmsLocale(data.receipt, locale)) {
                        const reported = data.receipt && data.receipt.cost_usd;
                        const costNote = Number.isFinite(reported) && reported >= 0 ? ` Search reported $${reported.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')} spent.` : '';
                        write('failed', { live: live(`<p class="xs-note">${esc(unconfirmed + costNote)}</p>`), spent }); return;
                    }
                    // What it cost is on the receipt line just below, exactly; the note says why the list is short.
                    const note = stopped ? `<p class="xs-note is-ok" role="status">${esc(stopped === 'time' ? 'Stopped at your time limit' : 'Stopped early')}: these are the results so far, and only what ran was charged.</p>` : '';
                    write('done', { live: live(note + views.multiResults(data, engines, { asked, locale })), spent });
                } else if (event === 'error') {
                    ended = true;
                    const note = why({ status: data && data.status, message: data && data.detail });
                    write('failed', { live: live(`<p class="xs-note">${esc(note)}</p>${state.results.length ? views.multiResults(state, engines, { pending: 'stopped' }) : ''}`) });
                }
            },
        });
        if (!ended) write('failed', { live: live(`<p class="xs-note">${esc('The search stopped before it finished. Try again.')}</p>`) });
    } catch (err) {
        console.warn('[exchange] search stream', payload.depth, err && err.status, err && err.code, (err && err.message) || '');
        if (!ended) write('failed', { live: live(`<p class="xs-note">${esc(why(err))}</p>${state.results.length ? views.multiResults(state, engines, { pending: 'stopped' }) : ''}`) });
    }
}

/**
 * Watch for new results: a web watch on OpenVibe.Search (a saved search with scope web) for these words, saved with the
 * person's own Network session (never a service token). Search runs it once a day and notifies them of results not
 * shown before. Answers { ok, text }: whether it is watching, and the line the page shows.
 */
async function saveWebWatch({ config, token, q, locale = {}, fetchImpl = globalThis.fetch }) {
    // The legacy saved-search endpoint accepts q/scope only. Never silently save a
    // locale-bound search as a broader watch, or activate a Find feed in its place.
    const checked = checkedLocale(locale, 'web');
    if (checked.error || Object.keys(checked.locale).length) return { ok: false, text: watchUnavailable };
    const svc = config.searchService || { url: 'https://search.openvibe.network', timeoutMs: 10_000 };
    try {
        const r = await fetchImpl(`${svc.url}/api/v1/saved-searches`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ q, scope: 'web' }),
            signal: AbortSignal.timeout(svc.timeoutMs || 10_000),
        });
        if (r.status === 201) return { ok: true, text: `Watching the web for “${q.slice(0, 120)}”: once a day you will be told about results not shown before.` };
        if (r.status === 200) return { ok: true, text: `You already watch the web for “${q.slice(0, 120)}”.` };
        if (r.status === 409) return { ok: false, text: 'You already watch the most searches allowed (10). Remove one at search.openvibe.network/saved first.' };
        if (r.status === 401 || r.status === 403) return { ok: false, text: 'Your sign-in could not save the watch. Sign out and in again.' };
        return { ok: false, text: 'The watch could not be saved right now. Try again in a moment.' };
    } catch (err) {
        console.warn('[exchange] search watch', (err && err.message) || err);
        return { ok: false, text: 'The watch could not be saved right now. Try again in a moment.' };
    }
}

function createSearchRoutes({ config, ai }) {
    const r = express.Router();
    r.use(express.urlencoded({ extended: false, limit: '8kb' }));
    const render = async (req, res, found = [], query = {}, status = 200) =>
        send(res, status, {
            viewer: req.viewer,
            config,
            path: req.originalUrl,
            title: 'Web Search API for AI Answers',
            description: 'AI web search API for people and agents: set how deep, run several searches at once, get every engine\'s answers merged and deduplicated, or a sourced answer. One key, a receipt with every answer.',
            ...(findHead(config) ? { head: raw(findHead(config)) } : {}),
            body: raw(views.searchPage({ find: findHead(config) ? FIND_PATH : null, engines: await ai.searchEngines(), found, query, dive: typeof ai.deepDiveDepths === 'function' ? await ai.deepDiveDepths('research').catch(() => null) : null, multi: query.multi || null, apiBase: config.api && config.api.publicUrl, depths: typeof ai.searchDepths === 'function' ? ai.searchDepths() : [], accuracy: Boolean(searchAccuracy.latest()) })),
        });
    // Search, measured (plan AD.34 next 2): the latest accuracy run, and its data for anyone to check.
    r.get('/search/accuracy', (req, res) => {
        const run = searchAccuracy.latest();
        if (!run) return res.status(404).end('No accuracy run yet');
        return send(res, 200, {
            viewer: req.viewer, config, path: req.originalUrl, index: true,
            title: 'How accurate is search?',
            description: `Exchange search measured on ${run.questions.length} SimpleQA questions at each depth (${run.measured}): how often the sourced answer is right, how often the answer was in the sources, the typical time and cost. Strictly graded; the data is public.`,
            body: raw(accuracyView.accuracyPage(run)),
        });
    });
    r.get('/search/accuracy.json', (req, res) => {
        const run = searchAccuracy.latest();
        if (!run) return res.status(404).json({ error: 'No accuracy run yet' });
        res.set({ 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*' }).json(run);
    });
    r.get('/search', (req, res) => {
        const kind = ['web', 'images', 'icons'].includes(req.query.kind) ? req.query.kind : 'web';
        const checked = checkedLocale(req.query, kind);
        return render(req, res, [], {
            q: one(req.query.q, 500), kind, ...checked.locale, mode: req.query.mode === 'compare' ? 'compare' : 'single',
            depth: DEPTHS.includes(req.query.depth) ? req.query.depth : 'fast', answer: req.query.answer === '1',
            engine: one(req.query.engine), first: one(req.query.first), second: one(req.query.second), third: one(req.query.third),
            max_cost_usd: req.query.max_cost_usd == null ? '' : one(req.query.max_cost_usd, 30),
            free_only: kind === 'web' && req.query.free === '1', time_limit: TIME_LIMITS.includes(Number(req.query.time)) ? Number(req.query.time) : null,
            steps: stepsOf(req.query),
            note: checked.error || (req.query.chosen === '1' ? 'The Unsplash download event was recorded once for that picture.' : one(req.query.note, 240)),
            noteOk: !checked.error && req.query.ok === '1',
            // A linked web search runs itself for a signed-in person (the stream script reads data-autorun); a crawler
            // or a signed-out visitor gets the form with the words in it and never starts a paid search.
            autorun: !checked.error && req.viewer?.kind === 'user' && Boolean(one(req.query.q, 500).trim()) && (req.query.kind || 'web') === 'web' && req.query.mode !== 'compare' && req.query.run === '1',
        }, checked.error ? 422 : 200).catch((err) => res.status(500).end(String((err && err.message) || err)));
    });
    r.post('/search', async (req, res) => {
        if (req.viewer?.kind !== 'user')
            return res.redirect(303, '/auth/login?next=%2Fsearch');
        if (!sameOrigin(req, config.baseUrl)) return res.sendStatus(403);
        const kind = ['web', 'images', 'icons'].includes(req.body.kind) ? req.body.kind : 'web';
        const body = req.body || {};
        const out = await runSearch({ ai, token: req.viewer.token, body, kind, engines: await ai.searchEngines(), timeoutMs: config.ai.searchTimeoutMs });
        const checked = checkedLocale(body, kind);
        await render(req, res, out.results, {
            q: one(body.q, 500), kind, mode: out.mode, multi: out.multi || null,
            depth: out.depth || (DEPTHS.includes(body.depth) ? body.depth : 'fast'), answer: body.answer === 'true' || body.answer === 'on' || body.answer === '1',
            more: String(body.more || '').slice(0, 2600), include: one(body.include, 600), exclude: one(body.exclude, 600), from: one(body.from, 10),
            engine: one(body.engine), first: one(body.first), second: one(body.second), third: one(body.third),
            max_cost_usd: capOf(body.max_cost_usd) == null ? '' : String(capOf(body.max_cost_usd)),
            free_only: kind === 'web' && yes(body.free_only), time_limit: TIME_LIMITS.includes(Number(body.time_limit)) ? Number(body.time_limit) : null,
            steps: stepsOf(body),
            category: CATEGORIES.includes(body.category) ? body.category : '', highlights: yes(body.highlights), summary: yes(body.summary),
            to: one(body.to, 10), must: String(body.must || '').slice(0, 600), mustnot: String(body.mustnot || '').slice(0, 600),
            similar: one(body.similar, 2000), objective: String(body.objective || '').slice(0, 1000), decide: String(body.decide || '').slice(0, 4000),
            spent: out.spent, note: out.note,
            ...(!checked.error ? Object.fromEntries(Object.entries(filterBody(body, kind)).map(([key, value]) => [key, String(value)])) : {}),
        }, out.invalidLocale ? 422 : 200);
    });
    r.post('/search/stream', async (req, res) => {
        if (req.viewer?.kind !== 'user') return res.status(401).json({ error: 'Sign in to search' });
        if (!sameOrigin(req, config.baseUrl)) return res.sendStatus(403);
        if (typeof ai.meStream !== 'function') return res.status(503).json({ error: 'Streaming is not available' });
        const body = req.body || {};
        const [engines, dive] = await Promise.all([
            ai.searchEngines().catch(() => []),
            typeof ai.deepDiveDepths === 'function' ? ai.deepDiveDepths('research').catch(() => null) : null,
        ]);
        res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
        res.flushHeaders();
        let open = true;
        // The page closed or its Stop dropped the connection: the search on AI stops too, and is charged only what ran.
        const gone = new AbortController();
        res.on('close', () => { open = false; if (!res.writableFinished) gone.abort(); });
        const write = (event, data) => { if (open && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
        await streamSearch({ ai, token: req.viewer.token, body, engines, apiBase: config.api && config.api.publicUrl, dive, write, signal: gone.signal });
        res.end();
    });
    // Stop: ends the person's running search early (AI's POST /v1/search/stop with their session). The stream still
    // finishes, with what it found and what it cost.
    r.post('/search/stop', async (req, res) => {
        if (req.viewer?.kind !== 'user') return res.status(401).json({ error: 'Sign in to search' });
        if (!sameOrigin(req, config.baseUrl)) return res.sendStatus(403);
        const id = one(req.body && req.body.id, 64);
        if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) return res.status(400).json({ error: 'No search named' });
        try {
            await ai.meRequest(req.viewer.token, '/v1/search/stop', { method: 'POST', body: { id } });
            return res.json({ stopped: true });
        } catch (err) {
            return res.status(err && err.status === 404 ? 404 : 502).json({ error: err && err.status === 404 ? 'That search has already finished' : 'The search could not be stopped' });
        }
    });
    // Watch for new results: a web watch on OpenVibe.Search (a saved search with scope web) for these words, saved with
    // the person's own Network session. Search runs it once a day and notifies them of results not shown before.
    r.post('/search/watch', async (req, res) => {
        if (req.viewer?.kind !== 'user') return res.redirect(303, '/auth/login?next=%2Fsearch');
        if (!sameOrigin(req, config.baseUrl)) return res.sendStatus(403);
        const q = one(req.body && req.body.q, 300).trim();
        if (!q) return res.redirect(303, '/search');
        const checked = checkedLocale(req.body || {}, 'web');
        const note = await saveWebWatch({ config, token: req.viewer.token, q, locale: req.body || {} });
        const next = new URLSearchParams({ q, ...checked.locale, note: note.text });
        if (!checked.error && !Object.keys(checked.locale).length) next.set('run', '1');
        if (note.ok) next.set('ok', '1');
        res.redirect(303, `/search?${next}`);
    });
    // A person choosing an Unsplash picture is the moment for its required download event, not search.
    r.post('/search/unsplash', async (req, res) => {
        if (req.viewer?.kind !== 'user')
            return res.redirect(303, '/auth/login?next=%2Fsearch');
        if (!sameOrigin(req, config.baseUrl)) return res.sendStatus(403);
        try {
            await ai.meRequest(req.viewer.token, '/v1/search/images/unsplash/download', {
                method: 'POST', body: { download_location: one(req.body.download_location, 8192) },
            });
            return res.redirect(303, '/search?chosen=1');
        } catch (err) {
            return res.redirect(303, '/search?note=' + encodeURIComponent(why(err)));
        }
    });
    return r;
}
module.exports = { stepsOf, createSearchRoutes, selectedEngines, runSearch, streamSearch, saveWebWatch, filterBody, v2Body, DEPTHS, CATEGORIES, pageOf, decisionsOf, payloadEngines };
