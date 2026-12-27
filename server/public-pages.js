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

/** The same descriptor, filter and ordering serve both the HTML and Markdown GET routes. */
async function modelsPage({ catalog, directory, bench, query = {} }) {
    const q = typeof query.q === 'string' ? query.q.slice(0,120) : '';
    const { selection } = require('./models-find');
    let picked;
    try {
        picked = selection(catalog,directory,query);
        if(bench && (q || query.rating_kind || query.sort==='quality')) {
            const board=await bench.board({kind:picked.values.rating_kind||'chat.arena'}).catch(()=>({rows:[]}));
            picked=selection(catalog,directory,query,board?.rows||[]);
        }
    } catch(err) { if(err instanceof RangeError)throw new InvalidSearch(err.message);throw err; }
    return { title:q?`AI models: ${q}`:'AI Models & LLM Prices', description:'Compare AI models and LLM API prices per million tokens: callable offers, measured speed, context length and provider-listed models.', body:raw(platform.modelsPage({catalog,directory,query,selection:picked})) };
}

module.exports = { InvalidSearch, pricingPage, modelsPage };
