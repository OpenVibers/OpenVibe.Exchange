'use strict';
/**
 * The first call a person copies (12-28, after OpenVibe.AI #1228): an Exchange key can call the small chat models our
 * own nodes serve, free, with no Balance. Every other model needs Balance, and paying from Balance is not open yet, so
 * an example that names one ends in 402. The quickstart, the API page, a new key's page, a model page and llms.txt
 * therefore all show one free model, read here from the live catalog, with FALLBACK when the catalog names none.
 *
 * Free for a key means what AI's free-chat.js reads: OpenVibe's own first-party node (access OWN_DEPLOYMENT, not a
 * community machine, not a rented GPU) serving a chat model at price 0. Its id is `<provider>/<model>`, as AI's
 * GET /v1/models lists it. Nothing here charges, prices or switches anything.
 */
const kit = require('openvibe-shared/kit');
const { esc } = require('../render/html');

const FALLBACK = 'local2/llama-3.2-1b-instruct';
const BASE = 'https://api.openvibe.exchange/v1';
const ENDPOINT = `${BASE}/chat/completions`;
const ID = /^[a-z0-9][a-z0-9._-]*\/[A-Za-z0-9][\w.:@-]*$/;

const NOT_CHAT = new Set(['embedding', 'embeddings', 'stt', 'asr', 'tts', 'speech', 'image', 'images', 'rerank', 'moderation']);
const chatKind = (x) => !NOT_CHAT.has(String((x && (x.kind || x.type)) || 'chat').toLowerCase());
const zero = (v) => v != null && v !== '' && Number(v) === 0;
/** A price of 0 in and out: said "Free" wherever a price is shown. */
const isZeroPrice = (p) => Boolean(p) && zero(p.in) && zero(p.out);

/** The id a key calls for this offer when our own node serves it free, else null. */
function freeIdOf(o) {
    if (!o || o.trust !== 'first-party' || o.access !== 'OWN_DEPLOYMENT' || o.on_our_gpus || o.status === 'down' || !chatKind(o)) return null;
    if (!(isZeroPrice(o.price) || (o.price == null && o.free === true))) return null;
    const id = `${o.provider}/${o.model}`;
    return ID.test(id) ? id : null;
}

/** The free id this model answers a key with, or null (an 18+ model is never the first example). */
function freeIdOfModel(m) {
    if (!m || m.uncensored || !chatKind(m)) return null;
    for (const o of m.offers || []) { const id = freeIdOf(o); if (id) return id; }
    return null;
}

/** The free chat model of the live catalog, else the one AI #1228 answered 200 with. */
function freeModel(catalog) {
    for (const m of (catalog && catalog.models) || []) { const id = freeIdOfModel(m); if (id) return id; }
    return FALLBACK;
}

const freeSentence = (id) => `${id} is small and free: no Balance, one call at a time per key, and when the node is busy it answers 429 with Retry-After, the seconds to wait before you send again.`;
const FIND_SENTENCE = 'GET /v1/models?available=1 lists the models that answer now; a model id that is not there answers 404 model_not_found.';
const PAID_SENTENCE = 'Paying from Balance is not open yet, so a key cannot call this model for now.';
const OTHERS_SENTENCE = 'Every other model is paid from Balance, and paying from Balance is not open yet.';

/** The same first call in curl, Python and JavaScript. */
function examples(id) {
    const ask = 'Name three uses for a paperclip.';
    return {
        curl: `curl ${ENDPOINT} \\\n  -H "Authorization: Bearer $OPENVIBE_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify({ model: id, messages: [{ role: 'user', content: ask }] })}'`,
        python: [
            '# pip install openai',
            'import os',
            'from openai import OpenAI',
            '',
            `client = OpenAI(base_url='${BASE}', api_key=os.environ['OPENVIBE_KEY'])`,
            'reply = client.chat.completions.create(',
            `    model='${id}',`,
            `    messages=[{'role': 'user', 'content': '${ask}'}],`,
            ')',
            'print(reply.choices[0].message.content)',
        ].join('\n'),
        node: [
            '// npm i openai',
            "import OpenAI from 'openai';",
            '',
            `const client = new OpenAI({ baseURL: '${BASE}', apiKey: process.env.OPENVIBE_KEY });`,
            'const reply = await client.chat.completions.create({',
            `    model: '${id}',`,
            `    messages: [{ role: 'user', content: '${ask}' }],`,
            '});',
            'console.log(reply.choices[0].message.content);',
        ].join('\n'),
    };
}

/**
 * The first call as HTML: the free sentence, the curl (and, with all: true, Python and JavaScript) and where to see
 * the rest. `prefix` keeps the snippet ids unique on a page.
 */
function firstCallHtml({ catalog = null, id = null, prefix = 'first', all = true } = {}) {
    const model = id || freeModel(catalog);
    const ex = examples(model);
    const [free, find] = notes(model);
    return `${free}
${kit.snippet({ code: ex.curl, id: `${prefix}-curl` })}
${all ? `${kit.snippet({ code: ex.python, id: `${prefix}-python` })}
${kit.snippet({ code: ex.node, id: `${prefix}-node` })}` : ''}
${find}`;
}

/**
 * What every first call says beside its example, as two paragraphs: the free sentence (small, free, one call at a
 * time, 429 with Retry-After when busy) and where to see what answers (GET /v1/models?available=1, 404
 * model_not_found). One source, so no page that shows the call leaves its rules out.
 */
function notes(id, cls = 'ex-prose') {
    return [`<p class="${cls}">${esc(freeSentence(id))}</p>`, `<p class="${cls}">${esc(FIND_SENTENCE)}</p>`];
}

module.exports = { FALLBACK, ENDPOINT, FIND_SENTENCE, PAID_SENTENCE, OTHERS_SENTENCE, isZeroPrice, freeIdOf, freeIdOfModel, freeModel, freeSentence, examples, notes, firstCallHtml };
