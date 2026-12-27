'use strict';
// The public pages an HTML route (http/pages.js) and its Markdown twin (agent-pages.js) both draw from one function, so
// the twin cannot drift from its page: /pricing.md had lost the tariff and the billing and idle terms for a two-line
// stub, and /models.md searched another way (a substring over names, none of the filters, 200 for a bad filter).
const { raw } = require('./render/html');
const platform = require('./views/platform');

/** An invalid model search: the page and its twin both answer 400 with the reason. */
class InvalidSearch extends RangeError {
    constructor(message) { super(message); this.name = 'InvalidSearch'; this.status = 400; }
}

function pricingPage() {
    return {
        title: 'AI API Pricing, Per Token',
        description: 'AI API pricing before you call: your own provider key at the provider price (OpenVibe adds 0%), managed models per million tokens, your own GPU endpoint by the hour, search per 1,000.',
        body: raw(platform.pricingPage()),
    };
}

const SEARCH_KEYS = ['q', 'capability', 'provider', 'max_price', 'min_price', 'max_speed_ms', 'rating_kind'];

/**
 * /models for a query (the request's parsed query object): the same search, filters and status rule on the page and
 * its twin. `bench` reads the ratings a search sorts by; a failing read leaves them out, never the models.
 * Throws InvalidSearch for a filter out of range.
 */
async function modelsPage({ catalog, directory, bench, query = {} }) {
    const status = String(query.status || 'available').toLowerCase();
    const q = typeof query.q === 'string' ? query.q.slice(0, 120) : '';
    let searchResults = null;
    if (SEARCH_KEYS.some((k) => query[k])) {
        const { parseSearch, searchCatalog } = require('./model-search');
        let params;
        try { params = parseSearch(query); } catch (err) {
            if (err instanceof RangeError) throw new InvalidSearch(err.message);
            throw err;
        }
        const board = bench ? await bench.board({ kind: params.ratingKind }).catch(() => ({ rows: [] })) : { rows: [] };
        searchResults = searchCatalog(catalog, (board && board.rows) || [], params);
    }
    return {
        title: q ? `AI models: ${q}` : 'AI Models & LLM Prices',
        description: 'Compare every AI model and LLM API price per million tokens: live offers, measured speed, uptime, context length and data policy.',
        body: raw(platform.modelsPage({ catalog: ['preview', 'spotted', 'retired'].includes(status) ? { ...catalog, models: [] } : catalog, query, searchResults })
            + require('./model-directory').directoryList((directory && directory.models) || [], query, (catalog.models || []).map((m) => m.slug))),
    };
}

module.exports = { InvalidSearch, pricingPage, modelsPage };
