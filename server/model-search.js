'use strict';

const { ratingFor } = require('./analysis');
const { sellable } = require('./offer-rights');

const TASKS = {
    coder: ['code', 'coding', 'programming', 'developer'],
    vision: ['image', 'images', 'picture', 'visual'],
    tools: ['agent', 'function', 'tool'],
    json: ['structured', 'json'],
};
const clean = (value) => String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const number = (value) => value === '' || value == null ? null : Number.isFinite(Number(value)) ? Number(value) : null;

function parseSearch(query = {}) {
    const q = String(query.q || '').slice(0, 200).trim();
    const words = clean(q).match(/[\p{L}\p{N}]+/gu) || [];
    const intent = {
        cheap: words.some((w) => ['cheap', 'budget', 'affordable', 'barato', 'economico', 'bonmarche'].includes(w)),
        fast: words.some((w) => ['fast', 'quick', 'rapido', 'rapide', 'schnell'].includes(w)),
        capabilities: Object.keys(TASKS).filter((key) => words.some((w) => w === key || TASKS[key].includes(w))),
    };
    const inlineMax = clean(q).match(/(?:under|below|less than|menos de|sous)\s*\$?\s*(\d+(?:\.\d+)?)/);
    const maxPrice = query.max_price !== undefined ? number(query.max_price) : inlineMax ? number(inlineMax[1]) : null;
    const minPrice = query.min_price !== undefined ? number(query.min_price) : null;
    const maxSpeed = query.max_speed_ms !== undefined ? number(query.max_speed_ms) : null;
    const capability = String(query.capability || '').toLowerCase();
    if ([minPrice, maxPrice, maxSpeed].some((n) => n !== null && (n < 0 || n > 1e6))) throw new RangeError('Filters must be between 0 and 1000000.');
    if (capability && !/^[a-z0-9_-]{1,40}$/.test(capability)) throw new RangeError('Invalid capability.');
    const ratingKind = String(query.rating_kind || 'chat.arena');
    if (!/^[a-z0-9][a-z0-9_.-]{0,79}$/.test(ratingKind)) throw new RangeError('Invalid benchmark kind.');
    return { q, words, intent, maxPrice, minPrice, maxSpeed, capability, ratingKind,
        provider: String(query.provider || '').slice(0, 80), sort: ['price', 'speed', 'quality'].includes(query.sort) ? query.sort : 'relevance' };
}

const IGNORED = new Set(['model', 'models', 'a', 'an', 'the', 'for', 'with', 'under', 'below', 'less', 'than', 'de', 'sous', 'cheap', 'budget', 'affordable', 'fast', 'quick', 'coder', 'coding', 'vision', 'image', 'images', 'picture', 'visual', 'code', 'programming', 'developer', 'agent', 'function', 'tool', 'json', 'structured', 'benchmark', 'benchmarks', 'quality']);
const termsOf = (words) => words.filter((w) => !IGNORED.has(w) && !/^\d+(?:\.\d+)?$/.test(w));
const explicitCoderOf = (model) => {
    const caps = model.capabilities || {};
    return Boolean(caps.code || caps.coding || /cod(e|er|ing)/i.test(`${model.name} ${model.slug}`));
};

/**
 * Does the model itself match the words and capabilities asked for? Every word is found in its name, slug, family,
 * description or the provider of an offer that answers now and OpenVibe may sell (neither a down offer nor an unsold
 * one is a hit: the row would show another offer instead). Offer filters (price, speed, provider) are not read here.
 */
function modelMatchesWords(model, params) {
    const { words, intent, capability } = params;
    const caps = model.capabilities || {};
    const explicitCoder = explicitCoderOf(model);
    const hasCap = (key) => key === 'coder' ? (model.type === 'chat' && (explicitCoder || caps.tools || caps.json)) : Boolean(caps[key]);
    if (capability && !hasCap(capability)) return false;
    if (intent.capabilities.some((key) => !hasCap(key))) return false;
    const hay = clean([model.name, model.slug, model.family, model.description, ...(model.offers || []).filter((o) => o && o.status !== 'down' && sellable(o)).flatMap((o) => [o.provider, o.provider_name])].join(' '));
    return !termsOf(words).some((term) => !hay.includes(term));
}

/**
 * A model listed but never sold (plan 398) matches a search by the same words as one that is sold: "Qwen Max" finds
 * Qwen3 Max either way. It has no offer to quote, so any offer filter (a price, a speed or a provider) never matches it.
 */
function listedMatches(model, params) {
    if (params.minPrice !== null || params.maxPrice !== null || params.maxSpeed !== null || params.provider) return false;
    return modelMatchesWords(model, params);
}

function searchCatalog(catalog, rows, params) {
    const { words, intent, minPrice, maxPrice, maxSpeed, provider } = params;
    const terms = termsOf(words);
    const results = [];
    for (const model of catalog.models || []) {
        const caps = model.capabilities || {};
        const explicitCoder = explicitCoderOf(model);
        if (!modelMatchesWords(model, params)) continue;
        // A down offer cannot answer: it is dropped before any filter or ranking, so a search never matches on it and
        // then shows (or quotes) another offer outside the filters asked for. A search finds what can be called, so an
        // offer OpenVibe may not sell is dropped the same way (server/offer-rights.js).
        const offers = (model.offers || []).filter((o) => {
            if (!o || o.status === 'down') return false;
            if (!sellable(o)) return false;
            if (provider && !clean(`${o.provider} ${o.provider_name}`).includes(clean(provider))) return false;
            const p = o.price && number(o.price.out);
            const speed = o.speed && number(o.speed.p50_ms);
            if (minPrice !== null && (p === null || p < minPrice)) return false;
            if (maxPrice !== null && (p === null || p > maxPrice)) return false;
            if (maxSpeed !== null && (speed === null || speed > maxSpeed)) return false;
            return true;
        });
        if (!offers.length) continue;
        offers.sort((a, b) => (number(a.price?.out) ?? Infinity) - (number(b.price?.out) ?? Infinity));
        const best = intent.fast ? [...offers].sort((a, b) => (number(a.speed?.p50_ms) ?? Infinity) - (number(b.speed?.p50_ms) ?? Infinity))[0] : offers[0];
        const rating = ratingFor(model, rows);
        const nameScore = terms.reduce((score, term) => score + (clean(model.name).includes(term) ? 2 : 0), 0);
        results.push({ model: model.slug, name: model.name, family: model.family, capabilities: caps,
            provider: best.provider_name || best.provider, price: best.price || null, speed: best.speed || null,
            quality: rating ? { elo: rating.elo, games: rating.games, kind: params.ratingKind } : null,
            offers: offers.length, task_match: intent.capabilities.includes('coder') && !explicitCoder ? 'General chat model; coding quality is not measured here' : null,
            score: nameScore + (model.requests_7d || 0) / 10000 });
    }
    const sort = params.sort !== 'relevance' ? params.sort : intent.fast ? 'speed' : intent.cheap ? 'price' : 'relevance';
    const metric = (r) => sort === 'speed' ? number(r.speed?.p50_ms) ?? Infinity : sort === 'quality' ? -(number(r.quality?.elo) ?? -Infinity) : number(r.price?.out) ?? Infinity;
    results.sort((a, b) => sort === 'relevance' ? b.score - a.score || metric(a) - metric(b) : metric(a) - metric(b) || b.score - a.score);
    return results;
}

module.exports = { parseSearch, searchCatalog, listedMatches };
