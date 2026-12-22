'use strict';
/**
 * /search/lists (12-04, the owner's Exa ask; AI's /v1/search/lists, Exa's Websets): "find me a list of …". The form
 * says what the list is of, what each one must be and which columns to fill; the list builds on OpenVibe.AI in the
 * background and its page refreshes itself until it is done: matches first, each condition answered with its reason
 * and sources, the columns filled, the rejected a tap away, the whole list as CSV.
 */
const kit = require('openvibe-shared/kit');
const { esc } = require('../render/html');

const ENTITIES = [['company', 'Companies'], ['person', 'People'], ['paper', 'Papers'], ['article', 'Articles'], ['place', 'Places'], ['product', 'Products'], ['other', 'Anything']];
const BUILDING = ['queued', 'discovering', 'verifying'];
const STATUS_WORDS = { queued: 'Starting', discovering: 'Searching for candidates', verifying: 'Checking each one', done: 'Done', cancelled: 'Stopped', error: 'Failed' };
const EXAMPLES = [
    ['AI startups in Lisbon', 'company', 'Founded in 2020 or later\nHas raised a seed round or more', 'founded: The year it was founded\nfunding: The money it has raised, and when'],
    ['Open-source vector databases', 'product', 'Open-source licence\nReleased a version in the last year', 'licence: Its licence\nstars: Its GitHub stars'],
    ['Researchers working on speech recognition for African languages', 'person', 'Published on it since 2023', 'affiliation: Where they work\npaper: Their most recent paper on it'],
];
const when = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : ''; };
const money = (n) => `$${Number(n || 0).toFixed(Number(n) && Number(n) < 0.01 ? 4 : 2)}`;
const tone = (s) => (s === 'done' ? 'ok' : s === 'error' ? 'bad' : s === 'cancelled' ? '' : 'live');

/** "Name: what to find" lines → AI's enrichments. */
function columnsOf(text) {
    const out = [], seen = new Set();
    for (const line of String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 10)) {
        const at = line.indexOf(':');
        const label = (at > 0 ? line.slice(0, at) : line).trim();
        let name = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
        if (!name) continue;
        if (!/^[a-z]/.test(name)) name = `c_${name}`.slice(0, 40);
        if (seen.has(name)) continue;
        seen.add(name);
        const instructions = (at > 0 ? line.slice(at + 1) : line).trim() || label;
        const type = /\b(how many|number of|count|stars|employees|year)\b/i.test(instructions + ' ' + label) ? 'number' : /\b(website|url|link|page)\b/i.test(label) ? 'url' : 'text';
        out.push({ name, type, instructions: instructions.slice(0, 500) });
    }
    return out;
}
/** "Name https://site" lines → AI's candidates (a site at the end of the line is the candidate's own). */
function namesOf(text, max = 25) {
    const seen = new Set();
    const out = [];
    for (const line of String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
        const m = line.match(/^(.*?)[\s,;|]+(https?:\/\/\S+)$/i);
        const name = (m ? m[1] : line).trim().slice(0, 200);
        const key = name.toLowerCase();
        if (!name || seen.has(key)) continue;
        seen.add(key);
        out.push(m ? { name, url: m[2].slice(0, 500) } : name);
        if (out.length >= max) break;
    }
    return out;
}
const linesOf = (text, max, len) => String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, max).map((l) => l.slice(0, len));

function formCard(form = {}, { note = '' } = {}) {
    const entity = ENTITIES.some(([k]) => k === form.entity) ? form.entity : 'company';
    const count = [10, 25].includes(Number(form.count)) ? Number(form.count) : 10;
    return `<form method="post" action="/search/lists" class="xl-form" id="xl-form">`
        + (note ? `<p class="xs-note" role="alert">${esc(note)}</p>` : '')
        + `<label class="xs-field xs-field--wide"><span>What is the list of?</span><input name="query" required maxlength="500" placeholder="AI startups in Lisbon" autocomplete="off" value="${esc(form.query || '')}"></label>`
        // The kinds ride one row that scrolls sideways on a phone, as the search page's kinds of page do.
        + `<div class="xl-kind"><span class="xl-legend" id="xl-kind-l">Each one is</span><fieldset class="xs-cats" data-ov-scroll="strip" aria-labelledby="xl-kind-l">${ENTITIES.map(([k, l]) => `<label><input type="radio" name="entity" value="${k}"${k === entity ? ' checked' : ''}><span>${l}</span></label>`).join('')}</fieldset></div>`
        + `<label class="xs-field xs-field--wide"><span>Each must</span><textarea name="criteria" rows="3" maxlength="1600" placeholder="One condition per line, up to five:&#10;Founded in 2020 or later&#10;Has raised a seed round or more">${esc(form.criteria || '')}</textarea><small>Every candidate is checked against each one from its sources: yes, no or not sure, with the reason.</small></label>`
        + `<label class="xs-field xs-field--wide"><span>Columns to fill</span><textarea name="columns" rows="3" maxlength="3000" placeholder="One per line, a name and what to find, up to ten:&#10;founded: The year it was founded&#10;funding: The money it has raised">${esc(form.columns || '')}</textarea><small>Filled only from the sources; empty when they do not say.</small></label>`
        // Your own names (AI's candidates, Exa's imports): checked and filled in instead of searched for.
        + `<details class="xl-own"${form.names ? ' open' : ''}><summary>Check my own names instead</summary><label class="xs-field xs-field--wide"><span class="ex-sr">Your own names</span><textarea name="names" rows="4" maxlength="8000" placeholder="One per line, up to 25, a name and its site if you have it:&#10;Alfama Lanterns https://alfama.example">${esc(form.names || '')}</textarea><small>Nothing is searched for: each one is checked against the conditions and its columns filled in.</small></label></details>`
        + `<fieldset class="xs-modes xl-count"><legend class="xl-legend">How many</legend>${[10, 25].map((n) => `<label><input type="radio" name="count" value="${n}"${n === count ? ' checked' : ''}><span>Up to ${n}</span></label>`).join('')}</fieldset>`
        + `<div class="xl-go">${kit.button({ label: 'Build the list', type: 'submit', icon: 'spark' })}<small>It builds in the background, a few minutes for 25; this page follows it. Free engines on your account, five lists a day.</small></div>`
        + `</form>`;
}

function examples() {
    return `<details class="xl-examples"><summary>Examples</summary><ul>${EXAMPLES.map(([q, e, c, cols]) => `<li><a href="/search/lists?${new URLSearchParams({ q, entity: e, criteria: c, columns: cols })}">${esc(q)}</a></li>`).join('')}</ul></details>`;
}

function apiCard(apiBase) {
    const base = String(apiBase || 'https://api.openvibe.exchange').replace(/\/+$/, '');
    const code = `curl ${base}/v1/search/lists \\\n  -H "Authorization: Bearer $OPENVIBE_EXCHANGE_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"query": "AI startups in Lisbon", "entity": "company",\n       "criteria": ["Founded in 2020 or later"],\n       "enrichments": [{"name": "funding", "instructions": "The money it has raised"}],\n       "count": 50, "max_cost_usd": 1}'`;
    return `<details class="xs-code xl-api"><summary>${kit.icon('code')}<span>Use it in code</span><small>every engine, up to 100</small></summary>`
        + `<div class="xs-code-body"><p class="xs-note">With an Exchange key a list may use every engine and hold up to 100 items; it is billed to the key at what it cost, never past <code>max_cost_usd</code>. Read it back with <code>GET /v1/search/lists/:id</code>, or as CSV at <code>/items.csv</code>.</p><pre><code>${esc(code)}</code></pre></div></details>`;
}

function listsPage({ signedIn = false, lists = [], form = {}, note = '', apiBase = null, unavailable = '' } = {}) {
    const head = kit.head({ title: 'Lists', sub: 'Find a list on the web, each one checked against what you need, with the columns you ask for.', sticky: false, actions: [kit.button({ href: '/search', label: 'Search', icon: 'search', kind: 'quiet' })] });
    if (!signedIn) {
        return `<div class="ex-wrap xs xl">${head}${kit.empty({ icon: 'search', title: 'Sign in to build a list', text: 'A list is searched, checked and filled in for you, on your account.', action: { href: '/auth/login?next=%2Fsearch%2Flists', label: 'Sign in' } })}${apiCard(apiBase)}</div>`;
    }
    const rows = lists.map((l) => ({
        what: { href: `/search/lists/${encodeURIComponent(l.id)}`, text: l.query },
        status: STATUS_WORDS[l.status] || l.status,
        found: `${l.matched} of ${l.count}`,
        when: when(l.created_at),
    }));
    const mine = unavailable
        ? `<p class="xs-note">${esc(unavailable)}</p>`
        : kit.table({ label: 'Your lists', columns: [{ key: 'what', label: 'List', primary: true }, { key: 'status', label: 'Where it is' }, { key: 'found', label: 'Found' }, { key: 'when', label: 'Started', hide: 'sm' }], rows, empty: { icon: 'list', title: 'No lists yet', text: 'Your lists show here while they build and after.' } });
    return `<div class="ex-wrap xs xl">${head}<section class="xl-new" aria-label="A new list">${formCard(form, { note })}${examples()}</section>`
        + `<section class="xl-mine" aria-labelledby="xl-mine-h"><h2 id="xl-mine-h">Your lists${lists.length ? `<span class="ovk-count">${lists.length}</span>` : ''}</h2>${mine}</section>${apiCard(apiBase)}</div>`;
}

const MARK = { yes: ['check', 'Yes', 'ok'], no: ['close', 'No', 'bad'], unknown: ['help', 'Not sure', 'warn'] };
function answerCell(a) {
    if (!a) return '';
    const [ic, word, t] = MARK[a.value] || MARK.unknown;
    const cites = (a.citations || []).map((c) => `<a href="${esc(kit.url(c.url))}" rel="noopener nofollow" target="_blank" title="${esc(c.title || c.url)}">${Number(c.n)}</a>`).join(' ');
    return `<span class="xl-cell"><span class="xl-ans xl-ans--${t}">${kit.icon(ic)}<span class="ex-sr">${word}</span></span>${a.reason ? `<small class="xl-why">${esc(a.reason)}${cites ? ` <span class="xl-cites">${cites}</span>` : ''}</small>` : ''}</span>`;
}
function valueCell(v) {
    if (v == null || v === '') return '<span class="xl-none">—</span>';
    const s = String(v);
    return /^https?:\/\//.test(s) ? `<a href="${esc(kit.url(s))}" rel="noopener nofollow" target="_blank">${esc(s.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60))}</a>` : esc(s);
}

function listPage({ list, rejected = false }) {
    const building = BUILDING.includes(list.status);
    const meter = kit.meter({ value: list.matched, max: Math.max(1, list.count), label: 'Found so far', text: `${list.matched} of ${list.count}` });
    const words = building
        ? `${STATUS_WORDS[list.status]}${list.candidates ? ` · ${list.verified} of ${list.candidates} candidates checked` : ''}`
        : `${STATUS_WORDS[list.status] || list.status}${list.error ? `: ${list.error}` : ''} · ${list.verified} checked`;
    const cols = [
        { key: 'name', label: list.entity === 'person' ? 'Who' : 'Name', primary: true, html: true },
        { key: 'status', label: 'Result', html: true },
        ...list.criteria.map((c, i) => ({ key: `c${i}`, label: c, html: true })),
        ...list.enrichments.map((e) => ({ key: `e_${e.name}`, label: e.name.charAt(0).toUpperCase() + e.name.slice(1).replace(/_/g, ' '), html: true })),
        { key: 'sources', label: 'Sources', html: true, hide: 'sm' },
    ];
    const rows = (list.items || []).map((it) => {
        const r = {
            name: it.url ? `<a href="${esc(kit.url(it.url))}" rel="noopener nofollow" target="_blank">${esc(it.name)}</a>` : esc(it.name),
            status: kit.badge(it.status === 'match' ? 'Fits' : it.status === 'partial' ? 'Maybe' : 'No', it.status === 'match' ? 'ok' : it.status === 'partial' ? 'warn' : 'bad'),
            sources: (it.sources || []).slice(0, 8).map((s, i) => `<a href="${esc(kit.url(s.url))}" rel="noopener nofollow" target="_blank" title="${esc(s.title || s.url)}">${i + 1}</a>`).join(' '),
        };
        list.criteria.forEach((c, i) => { r[`c${i}`] = answerCell((it.criteria || {})[c]); });
        list.enrichments.forEach((e) => { r[`e_${e.name}`] = valueCell((it.enrichments || {})[e.name]); });
        return r;
    });
    const id = encodeURIComponent(list.id);
    const actions = [
        kit.button({ href: `/search/lists/${id}.csv`, label: 'CSV', icon: 'download', kind: 'quiet' }),
        kit.button({ href: rejected ? `/search/lists/${id}` : `/search/lists/${id}?rejected=1`, label: rejected ? 'Hide rejected' : 'Show rejected', kind: 'quiet' }),
    ];
    // Stop belongs to the build (in its card); Delete to the finished list (with the other actions).
    const stop = building ? `<form method="post" action="/search/lists/${id}/cancel" class="xl-inline xl-stop">${kit.button({ label: 'Stop', type: 'submit', kind: 'quiet', icon: 'stop' })}</form>` : '';
    const del = building ? '' : `<form method="post" action="/search/lists/${id}/delete" class="xl-inline">${kit.button({ label: 'Delete', type: 'submit', kind: 'quiet', icon: 'trash' })}</form>`;
    const poll = building ? `<script>(function(){var n=0;var t=setInterval(function(){if(document.hidden)return;if(++n>450){clearInterval(t);return;}fetch(location.pathname+'/state',{headers:{Accept:'application/json'}}).then(function(r){return r.ok?r.json():null;}).then(function(j){if(!j)return;var k=j.status+':'+j.verified+':'+j.matched;if(k!==document.body.dataset.xl){location.reload();}}).catch(function(){});},4000);document.body.dataset.xl=${JSON.stringify(`${list.status}:${list.verified}:${list.matched}`).replace(/</g, '\\u003c')};})();</script>` : '';
    const empty = building
        ? { icon: 'search', title: list.status === 'verifying' ? 'Checking the first candidates' : 'Looking for candidates', text: 'Matches show here as each one is checked.' }
        : { icon: 'list', title: 'Nothing fit', text: list.verified ? 'Every candidate failed a condition: show the rejected to see why.' : 'No candidates were found. Try wider words or fewer conditions.' };
    return `<div class="ex-wrap xs xl">${kit.head({ title: list.query, sub: `${ENTITIES.find(([k]) => k === list.entity)?.[1] || 'Anything'} · up to ${list.count} · ${list.billing === 'key' ? `cost ${money(list.cost_usd)}` : 'free engines'}`, back: { href: '/search/lists', label: 'Lists' }, sticky: false })}`
        + `<div class="xl-progress${building ? ' is-building' : ''}" role="status" aria-live="polite">${building ? '<span class="ov-mark" data-size="20" data-state="busy" aria-hidden="true"></span>' : ''}<span class="xl-progress-w">${esc(words)}</span>${meter}<span class="xl-progress-n">${list.matched} of ${list.count}</span>${stop}</div>`
        + `<div class="xl-actions">${actions.join('')}${del}</div>`
        + (list.criteria.length ? `<p class="xs-note xl-asked">Each must: ${list.criteria.map((c) => esc(c)).join(' · ')}</p>` : '')
        + kit.table({ label: list.query, columns: cols, rows, empty })
        + `</div>${poll}`;
}

/** The list as CSV, from the JSON AI answers (name, url, status, each condition, each column, sources). */
function csvOf(list) {
    const cell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s; };
    const head = ['name', 'url', 'status', ...list.criteria, ...list.enrichments.map((e) => e.name), 'sources'];
    const rows = (list.items || []).map((it) => [it.name, it.url, it.status, ...list.criteria.map((c) => ((it.criteria || {})[c] || {}).value || ''), ...list.enrichments.map((e) => (it.enrichments || {})[e.name]), (it.sources || []).map((s) => s.url).join(' ')]);
    return [head, ...rows].map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

module.exports = { listsPage, listPage, columnsOf, linesOf, namesOf, csvOf, ENTITIES, BUILDING };
