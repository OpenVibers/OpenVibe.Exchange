'use strict';
/**
 * Free is said only when AI says it is free now, on a current copy, with evidence that the offer answers (plan 376).
 *
 * AI sets an offer's free_now (a free-tier offer whose status is up or degraded) and the catalog's free_available
 * (some chat model is free now). Neither is enough alone: AI's status is "up" for an offer nobody has measured, and
 * an offer without a rate card passes its free-tier price ceiling. So an offer is free now only when every one of
 * these holds:
 *   - free_now === true and free_tier === true (a missing flag is not a yes; free_tier alone is the provider's rules);
 *   - its status is up or degraded, said (a missing status is unknown);
 *   - it has a real per-million price (an unpriced or nominal offer, `free: true` with no card, is not evidence);
 *   - it answered: uptime_24h, which AI sets only from 20 or more real attempts in the last 24 hours, is above 0.
 * And the copy it came from is current: not unavailable (AI unreachable, nothing kept) and not stale (a copy kept past
 * five minutes, or served after a failed read). server/ai.js drops the free flags from a stale copy (unknownFree).
 *
 * The catalog's free state has three values, and unknown is its own: 'available' (AI says so and some chat offer is
 * free now by the rule above), 'paused' (AI says free_available false on a current copy), 'unknown' (anything else).
 */
const ANSWERING = new Set(['up', 'degraded']);
const NOT_CHAT = new Set(['embedding', 'embeddings', 'stt', 'asr', 'tts', 'speech', 'image', 'images', 'rerank', 'moderation']);
const number = (v) => v != null && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v));
const priced = (o) => Boolean(o.price) && number(o.price.in) && number(o.price.out);
const answered = (o) => number(o.uptime_24h) && Number(o.uptime_24h) > 0;

const freeNow = (o) => Boolean(o && o.free_now === true && o.free_tier === true && ANSWERING.has(o.status) && priced(o) && answered(o));
// Said only when AI says so: a free-tier offer AI marked not free now. A missing free_now is unknown, not paused.
const freePaused = (o) => Boolean(o && o.free_tier === true && o.free_now === false);
// AI's word that an offer is not free-tier at all: neither a free claim nor a pause, so it does not blur a model's state.
const notFreeTier = (o) => o.free_tier === false && o.free_now !== true;

/**
 * A model's free state from its offers, for a model-level label: 'available' when some offer is free now (freeNow),
 * 'paused' only when every offer is either paused by AI's word (freePaused) or not free-tier at all, with at least one
 * paused; 'unknown' otherwise. A paused offer beside one whose free state is not known (a missing flag, or free_now
 * without the evidence) does not pause the whole model; each offer keeps its own label.
 */
function offersFreeState(offers) {
    const list = (Array.isArray(offers) ? offers : []).filter((o) => o && typeof o === 'object');
    if (list.some(freeNow)) return 'available';
    if (list.some(freePaused) && list.every((o) => freePaused(o) || notFreeTier(o))) return 'paused';
    return 'unknown';
}
// A copy that can carry a claim about now: AI answered it, and it is not past its five minutes.
const current = (catalog) => Boolean(catalog && typeof catalog === 'object' && catalog.unavailable !== true && catalog.stale !== true);
const isChat = (m) => !NOT_CHAT.has(String((m && (m.kind || m.type)) || 'chat').toLowerCase());

function freeState(catalog) {
    if (!current(catalog) || typeof catalog.free_available !== 'boolean') return 'unknown';
    if (catalog.free_available === false) return 'paused';
    const models = Array.isArray(catalog.models) ? catalog.models : [];
    return models.some((m) => isChat(m) && (m.offers || []).some(freeNow)) ? 'available' : 'unknown';
}
const freeAvailable = (catalog) => freeState(catalog) === 'available';

/** A copy of a stale catalog with its free flags removed: what it said about now is no longer known (not "paused"). */
function unknownFree(catalog) {
    if (!catalog || typeof catalog !== 'object') return catalog;
    const { free_available: _drop, ...rest } = catalog;
    if (!Array.isArray(catalog.models)) return rest;
    rest.models = catalog.models.map((m) => {
        if (!m || typeof m !== 'object') return m;
        const { free_now: _model, ...model } = m;
        if (Array.isArray(m.offers)) model.offers = m.offers.map((o) => {
            if (!o || typeof o !== 'object') return o;
            const { free_now: _offer, ...offer } = o;
            return offer;
        });
        return model;
    });
    return rest;
}

module.exports = { freeNow, freePaused, offersFreeState, freeState, freeAvailable, unknownFree, current };
