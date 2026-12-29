'use strict';
/**
 * The first call a person copies (12-28, after OpenVibe.AI #1228 and #1240): an Exchange key can call the small chat
 * models our own nodes serve, free, with no Balance. Every other model needs Balance, and paying from Balance is not
 * open yet, so an example that names one ends in 402. The quickstart, the API page, a new key's page, a model page,
 * the home and llms.txt therefore show three steps in this order: the list of models, which needs no key; a key; and
 * a first call with a model the list marks free now.
 *
 * The free model's name is read from AI's own live list (ai.freeModels(): GET /v1/models?available=1, `free: true`),
 * never typed into the text. When the list names none, or cannot be read, the page says so and shows no call.
 * freeIdOf/freeIdOfModel still read one catalog model's own offers, for that model's page ("Free" in its table).
 * Nothing here charges, prices or switches anything.
 */
const kit = require('openvibe-shared/kit');
const { esc } = require('../render/html');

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

/** What a page knows when AI's list cannot be read: nothing about which model is free. */
const UNKNOWN = Object.freeze({ known: false, ids: [] });
/** AI's live list of free models ({ known, ids }), or UNKNOWN; a page never waits on a missing reader. */
async function freeListOf(ai) {
    if (!ai || typeof ai.freeModels !== 'function') return UNKNOWN;
    try { return (await ai.freeModels()) || UNKNOWN; } catch { return UNKNOWN; }
}
/** The first model the live list marks free now, or null (none free, or the list not read). */
function freeModel(list) {
    const id = list && list.known && Array.isArray(list.ids) ? list.ids[0] : null;
    return typeof id === 'string' && ID.test(id) ? id : null;
}

const freeSentence = (id) => `${id} is small and free: no Balance, one call at a time per key, and when the node is busy it answers 429 with Retry-After, the seconds to wait before you send again.`;
const FIND_SENTENCE = 'GET /v1/models?available=1 lists the models that answer now; a model id that is not there answers 404 model_not_found.';
const PAID_SENTENCE = 'Paying from Balance is not open yet, so a key cannot call this model for now.';
const OTHERS_SENTENCE = 'Every other model is paid from Balance, and paying from Balance is not open yet.';
const LIST_URL = `${BASE}/models?available=1`;
/** Quoted, so it works pasted into any shell (zsh reads an unquoted ? as a pattern). */
const LIST_CURL = `curl '${LIST_URL}'`;
const LIST_SENTENCE = 'The list of models needs no key. It names every model that answers now, and free: true marks the ones a key calls at no cost.';
const NONE_SENTENCE = 'No model is free right now, so there is no free call to copy yet. The list says when one is.';
const UNKNOWN_SENTENCE = 'We could not read the list just now, so we name no free model here. Ask the list yourself.';
/** What the page says in place of a call when no model is free now, or the list was not read. */
const noFreeSentence = (list) => (list && list.known ? NONE_SENTENCE : UNKNOWN_SENTENCE);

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
 * The first steps as HTML, in order: the list (no key), a key (unless `key: false`, on a page that has just made one),
 * then the first call on the free model of the live list, with its curl (and, with all: true, Python and JavaScript)
 * and its rules; or, when no model is free now, that sentence and no call. `id` names a model a page already knows is
 * free (a free model's own page). `prefix` keeps the snippet ids unique on a page.
 */
function firstCallHtml({ list = UNKNOWN, id = null, prefix = 'first', all = true, key = true } = {}) {
    const model = id || freeModel(list);
    const steps = [`<p class="ex-prose"><b>See the models.</b> ${esc(LIST_SENTENCE).replace('free: true', '<code>free: true</code>')}</p>
${kit.snippet({ code: LIST_CURL, id: `${prefix}-list` })}`];
    if (key) steps.push('<p class="ex-prose"><b>Make a key</b> in your <a href="/dashboard/keys#new">dashboard</a> and put it in <code>OPENVIBE_KEY</code>.</p>');
    if (!model) return `${steps.join('\n')}
<p class="ex-prose"><b>Send a first call.</b> ${esc(noFreeSentence(list))}</p>`;
    const ex = examples(model);
    const [free, find] = notes(model);
    return `${steps.join('\n')}
<p class="ex-prose"><b>Send a first call</b> with <code>${esc(model)}</code>, which the list marks free now.</p>
${free}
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

module.exports = { UNKNOWN, ENDPOINT, LIST_URL, LIST_CURL, LIST_SENTENCE, NONE_SENTENCE, UNKNOWN_SENTENCE, FIND_SENTENCE, PAID_SENTENCE, OTHERS_SENTENCE, isZeroPrice, freeIdOf, freeIdOfModel, freeListOf, freeModel, noFreeSentence, freeSentence, examples, notes, firstCallHtml };
