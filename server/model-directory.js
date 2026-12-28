'use strict';
const { esc } = require('./render/html');
const brands = require('openvibe-shared/brands');
const glyphs = require('openvibe-shared/glyphs');

const href = id => `/models/${encodeURIComponent(id)}`;
const { sellable } = require('./offer-rights');
const allowedStatus = new Set(['available', 'preview', 'spotted', 'retired']);
function withLiveCatalog(directoryModels = [], catalogModels = []) {
    const live = new Map(catalogModels.map(m => [m.slug, m]));
    const rows = directoryModels.map(m => ({ ...m, slug: m.id, offers: live.get(m.id)?.offers || [] }));
    const seen = new Set(rows.map(m => m.id));
    for (const m of catalogModels) {
        if (!m.slug || seen.has(m.slug)) continue;
        const offers = Array.isArray(m.offers) ? m.offers : [];
        const priced = offers.filter(o => o.price && sellable(o) && Number.isFinite(Number(o.price.out)));
        priced.sort((a, b) => Number(a.price.out) - Number(b.price.out));
        const cheapest = priced[0];
        const [provider, ...modelParts] = m.slug.split('/');
        rows.push({
            id: m.slug, slug: m.slug, provider, model: modelParts.join('/'), name: m.name || m.slug,
            family: m.family || null, status: 'available', routing_enabled: offers.length > 0,
            context_window: m.context ?? null, max_output: m.max_output ?? null, modalities: m.modalities || [],
            price: { input_per_million: cheapest?.price?.in ?? null, output_per_million: cheapest?.price?.out ?? null,
                cached_per_million: cheapest?.price?.cached ?? null, checked_at: cheapest?.updated_at || null,
                source: null },
            source: null, offers,
        });
        seen.add(m.slug);
    }
    return rows;
}
/**
 * The directory, filtered: q, status, provider (one, or several comma-separated), and (plan §AB.37: new models the hour
 * they appear, for News's wire through OpenVibe.Sources) since_days (first seen in the last N days, 1-90), sort=new
 * (newest first) and limit (1-500). Each model carries `url`, its page here.
 */
function select(models, query = {}) {
    const q = String(query.q || '').toLowerCase().slice(0, 120);
    const status = String(query.status || '').toLowerCase();
    const providers = new Set(String(query.provider || '').toLowerCase().slice(0, 200).split(',').map((x) => x.trim()).filter(Boolean));
    const days = Number.parseInt(query.since_days, 10);
    const since = Number.isFinite(days) && days >= 1 && days <= 90 ? Date.now() - days * 86_400_000 : null;
    let out = models.filter(m => (!q || `${m.name} ${m.id} ${m.family || ''}`.toLowerCase().includes(q))
        && (!allowedStatus.has(status) || m.status === status) && (!providers.size || providers.has(String(m.provider).toLowerCase()))
        && (since == null || Date.parse(m.first_seen_at || '') >= since));
    if (query.sort === 'new') out = out.slice().sort((a, b) => String(b.first_seen_at || '').localeCompare(String(a.first_seen_at || '')));
    const limit = Number.parseInt(query.limit, 10);
    if (Number.isFinite(limit) && limit >= 1) out = out.slice(0, Math.min(limit, 500));
    // A newest-first read is the "new models" feed (News's wire): each says so in a sentence.
    const maker = (m) => PROVIDER_NAMES[String(m.provider || '').toLowerCase()] || m.provider;
    return out.map((m) => ({ ...m, ...(m.url ? {} : { url: `https://openvibe.exchange${href(m.id)}` }),
        ...(query.sort === 'new' ? { headline: `New model from ${maker(m)}: ${m.name}` } : {}) }));
}
const usd = value => value == null || !Number.isFinite(Number(value)) ? 'Price not listed' : `$${Number(value)} per million tokens`;
/** "128K" / "1M": a context window the way people say it (binary sizes in K of 1,024, as providers name them). */
const tokens = (n) => {
    const v = Number(n);
    if (n == null || !Number.isFinite(v) || v <= 0) return null;
    if (v >= 1e6) return `${Number((v % 1048576 === 0 ? v / 1048576 : v / 1e6).toFixed(1))}M`;
    if (v >= 1000) return `${Math.round(v % 1024 === 0 ? v / 1024 : v / 1000)}K`;
    return String(v);
};
/** "$3/M out": the output price per million tokens, short. */
const amount = v => (typeof v !== 'number' && typeof v !== 'string') || String(v).trim() === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v);
const { dollars } = require('./render/price');
// Raw provider ids some registry rows carry instead of a name.
const PROVIDER_NAMES = { gemini: 'Google Gemini', google: 'Google', huggingface: 'Hugging Face', openai: 'OpenAI', anthropic: 'Anthropic',
    openrouter: 'OpenRouter', deepseek: 'DeepSeek', mistral: 'Mistral', xai: 'xAI', meta: 'Meta', arena: 'LMArena' };
/** A provider's name and its note: "OpenRouter (the last fallback)" → OpenRouter + "the last fallback". */
function providerOf(m) {
    const given = String(m.provider_name || '').trim() || PROVIDER_NAMES[String(m.provider || '').toLowerCase()];
    const raw = String(given || m.provider || 'Other');
    const hit = raw.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
    // `named`: the maker's own spelling (supplied or known), not the bare provider id it fell back to.
    return { ...(hit ? { name: hit[1], note: hit[2] } : { name: raw, note: '' }), named: Boolean(given) };
}
const STATUSES = ['available', 'preview', 'spotted', 'retired'];
const STATUS_LABEL = { all: 'All', available: 'Available', preview: 'Preview', spotted: 'Spotted', retired: 'Retired' };
/**
 * The registry under /models (Opus, 2026-11-11): every provider-listed model, grouped by provider in folds that say
 * how many and from what price, so 900+ rows read as one screen of providers. Every row stays in the HTML (crawlers
 * and find-in-page see the selected status); searches and small groups open the folds. Available is the initial view,
 * and the status switch keeps the search and counts every status, including explicit All.
 */
const CAPABILITIES = [
    ['chat', 'Chat', 'chat'], ['text', 'Text', 'file'], ['coder', 'Code', 'code'],
    ['image', 'Pictures', 'image'], ['vision', 'Vision', 'eye'], ['audio', 'Audio', 'volume'],
    ['video', 'Video', 'video'], ['tools', 'Tools', 'chip'], ['embedding', 'Embeddings', 'steps'],
];
function modelKinds(m) {
    const has = new Set((Array.isArray(m.modalities) ? m.modalities : []).map(v => String(v).toLowerCase()));
    if (m.kind) has.add(String(m.kind).toLowerCase());
    for (const [k, v] of Object.entries(m.capabilities || {})) if (v === true) has.add(k.toLowerCase());
    if (has.has('code') || has.has('coding')) has.add('coder');
    if (has.has('images') || has.has('image_generation')) has.add('image');
    if (has.has('speech') || has.has('tts') || has.has('asr')) has.add('audio');
    if (has.has('embeddings')) has.add('embedding');
    if (has.has('chat')) has.delete('text');
    return CAPABILITIES.filter(([k]) => has.has(k));
}
const pricesOf = m => [amount(m.price?.input_per_million), amount(m.price?.output_per_million)];
const callable = m => m.status === 'available' && m.routing_enabled === true;
const makerLetter = name => (String(name).trim().normalize('NFKD').match(/^[a-z]/i)?.[0] || '#').toUpperCase();
function makerMark(g) {
    const key = String(g.provider || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const slug = key === 'gemini' ? 'google' : key;
    const brand = brands.get(slug) ? slug : brands.get(g.name.toLowerCase().replace(/[^a-z0-9]/g, '')) ? g.name.toLowerCase().replace(/[^a-z0-9]/g, '') : null;
    const tint = Array.from(g.name).reduce((n,c) => (n * 31 + c.codePointAt(0)) >>> 0, 0) % 4;
    return `<span class="xr-mark xr-tint-${tint}" aria-hidden="true">${brand ? brands.svg(brand, { size: 20 }) : esc(Array.from(g.name.trim())[0]?.toUpperCase() || '?')}</span>`;
}
function directoryList(models, query = {}, activeSlugs = [], presentation = {}) {
    const active = new Set(activeSlugs);
    const pool = select(models, { ...query, status: '' }).filter(m => !active.has(m.id));
    const requested = String(query.status || '').toLowerCase();
    const status = ['all', ...STATUSES].includes(requested) ? requested : 'available';
    const rows = status === 'all' ? pool : pool.filter(m => m.status === status);
    const counts = { all: pool.length };
    for (const s of STATUSES) counts[s] = pool.filter(m => m.status === s).length;
    const keep = new URLSearchParams(Object.entries(query).filter(([k, v]) => k !== 'status' && typeof v === 'string' && v));
    const statusHref = (s) => { const p = new URLSearchParams(keep); p.set('status', s); return `/models?${p.toString()}#directory-more`; };
    const tabs = ['all', ...STATUSES].map(s => counts[s] || s === status
        ? `<a class="xr-tab${s === status ? ' is-on' : ''}" href="${esc(statusHref(s))}"${s === status ? ' aria-current="true"' : ''}>${esc(STATUS_LABEL[s])}<span>${counts[s]}</span></a>`
        : `<span class="xr-tab is-empty" aria-disabled="true">${esc(STATUS_LABEL[s])}<span>0</span></span>`).join('');
    const groups = new Map();
    for (const m of rows) {
        const p = providerOf(m);
        const groupKey=p.name.toLowerCase();
        const g = groups.get(groupKey) || { name: p.name, named: p.named, note: p.note, provider: m.provider, rows: [], callable: 0, kinds: new Set() };
        // A supplied spelling ("Claude") names the fold over a bare id ("claude"), whichever row comes first.
        if (p.named && !g.named) { g.name = p.name; g.named = true; }
        if (!g.note && p.note) g.note = p.note;
        g.rows.push(m); if (callable(m)) g.callable++;
        for (const [k] of modelKinds(m)) g.kinds.add(k);
        groups.set(groupKey, g);
    }
    const order = m => STATUSES.indexOf(m.status);
    const list = [...groups.values()].sort((a,b) => b.callable-a.callable || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    const narrowed = Boolean(query.q || query.provider) || (rows.length <= 40 && list.length <= 12);
    const letters = new Set(), stacks = new Map();
    const row = (m, unpriced) => {
        const ctx = tokens(m.context_window), [input, output] = pricesOf(m);
        const shown = modelKinds(m).slice(0, 3);
        const sid = shown.map(([key]) => CAPABILITIES.findIndex(([id]) => id === key)).join('');
        if (shown.length && !stacks.has(sid)) stacks.set(sid, shown);
        const signs = shown.length ? `<svg class="xr-caps" width="${shown.length*17}" viewBox="0 0 ${shown.length*17} 15" role="img" aria-labelledby="xr-l${sid}"><use href="#xr-cap-${sid}"/></svg>` : '';
        const price = unpriced ? '' : input == null && output == null ? '<span class="xr-price">Not priced</span>'
            : `<span class="xr-price">In ${input == null ? '–' : dollars(input)} · Out ${output == null ? '–' : dollars(output)}</span>`;
        return `<li class="xr-row${m.status === 'retired' ? ' is-retired' : ''}"><a href="${href(m.id)}"><span class="xr-model"><b>${esc(m.name)}</b><small>${esc(m.model || String(m.id).split('/').slice(1).join('/') || m.id)}</small></span>`
            + `<span class="xr-meta">${m.status !== 'available' ? `<span class="xr-status is-${esc(m.status)}">${esc(STATUS_LABEL[m.status] || m.status)}</span>` : ''}${signs}${ctx ? `<span>${esc(ctx)} ctx</span>` : ''}${price}</span>`
            // Every row here is outside the live catalogue (activeSlugs), so its link opens the registry's detail page,
            // which has no call: it says Details, never Use, even when the registry marks it available and routed.
            + '<span class="xr-use">Details</span></a></li>';
    };
    const fold = g => {
        const letter=makerLetter(g.name), jump=letters.has(letter)?'':` id="xr-letter-${letter === '#' ? 'other':letter.toLowerCase()}"`;
        letters.add(letter);
        const values = g.rows.map(pricesOf);
        const other = values.filter(([input, output]) => input !== 0 || output !== 0);
        const free = values.length - other.length;
        const outs = other.map(([,output]) => output).filter(v => v != null);
        const ins = other.map(([input]) => input).filter(v => v != null);
        const unpriced = !free && !outs.length && !ins.length;
        const positiveOut = outs.filter(v => v > 0);
        const rates = positiveOut.length ? positiveOut : outs.length ? outs : ins;
        const minimum = rates.length ? Math.min(...rates) : null;
        const figure = (free ? `<span class="xr-free">${free === values.length ? 'free' : free + ' free'}</span>` : '')
            + (minimum != null ? `<span>from ${esc(dollars(minimum))}/M ${outs.length ? 'out' : 'in'}</span>` : unpriced ? '<span>Not priced</span>' : '');
        const kinds=CAPABILITIES.filter(([k])=>g.kinds.has(k)).map(([,label])=>label.toLowerCase());
        const summary=kinds.length?kinds.join(', '):'Capabilities not listed';
        const sorted=[...g.rows].sort((a,b)=>order(a)-order(b)||String(a.name).localeCompare(String(b.name),'en',{numeric:true,sensitivity:'base'}));
        return `<details class="xr-group"${jump}${narrowed?' open':''}><summary>${makerMark(g)}<span class="xr-provider"><span class="xr-prov">${esc(g.name)}${g.note ? ' (' + esc(g.note) + ')' : ''}</span><small class="xr-prov-note">${esc(summary)}</small></span>`
            + `<span class="xr-sum"><span class="xr-n">${g.rows.length} ${g.rows.length===1?'model':'models'}</span>${figure}</span></summary><ul class="xr-list">${sorted.map(m=>row(m,unpriced)).join('')}</ul></details>`;
    };
    const cards=presentation.folded && query.sort ? `<ul class="xr-list xr-flat">${rows.map(m=>row(m,false)).join('')}</ul>` : list.map(fold).join('');
    const jumps=[...letters].sort((a,b)=>a.localeCompare(b)).map(l=>`<a class="ex-chip" href="#xr-letter-${l==='#'?'other':l.toLowerCase()}">${esc(l)}</a>`).join('');
    // One set of trusted Shared glyphs for all model rows; no repeat of their paths in the document.
    const used=new Map(); for(const kinds of stacks.values()) for(const [key,,icon] of kinds) used.set(key,icon);
    const symbols=[...used].map(([k,icon])=>`<symbol id="xr-g-${k}" viewBox="0 0 24 24">${glyphs.svg(icon,{size:14}).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</symbol>`).join('')
        + [...stacks].map(([sid,kinds])=>`<symbol id="xr-cap-${sid}" viewBox="0 0 ${kinds.length*17} 15">${kinds.map(([k],i)=>`<use href="#xr-g-${k}" x="${i*17}" width="15" height="15"/>`).join('')}</symbol>`).join('');
    const capLabels=[...stacks].map(([id,shown])=>`<span id="xr-l${id}">${esc(shown.map(([,name]) => name).join(', '))}</span>`).join('');
    if(presentation.folded)return `<div class="xr xr-folded">${symbols?`<svg aria-hidden="true" width="0" height="0" class="xr-symbols">${symbols}</svg><div hidden>${capLabels}</div>`:''}${query.sort?cards:`<div class="xr-groups${list.length>12?' xr-many':''}">${cards}</div>`}</div>`;
    return `<section class="ex-wrap xr" aria-labelledby="directory-more"><div class="xr-head"><h2 id="directory-more">More models in the registry</h2><p>Every model a provider lists, routed or not: ${counts.all.toLocaleString('en-US')} from ${new Set(pool.map(m=>providerOf(m).name.toLowerCase())).size} providers. Prices per million tokens (input / output); availability and prices are dated at their sources.</p></div>`
        + `<nav class="xr-tabs" data-ov-scroll="strip" aria-label="Model status">${tabs}</nav>${jumps?`<nav class="ex-chips xr-jump" aria-label="Jump to a maker by first letter" data-ov-scroll="strip">${jumps}</nav>`:''}${symbols?`<svg aria-hidden="true" width="0" height="0" class="xr-symbols">${symbols}</svg><div hidden>${capLabels}</div>`:''}`
        + (list.length?`<div class="xr-groups${list.length>12?' xr-many':''}">${cards}</div>`:'<p class="xm-empty">No more models match this search.</p>')+'</section>';
}
/** A date or a moment as the page prints it: in a <time datetime> a program can read; anything else as it stands. */
const when = (value, fallback = 'Not listed') => {
    const s = String(value == null ? '' : value);
    if (!/^\d{4}-\d{2}-\d{2}(?:[T ]|$)/.test(s) || Number.isNaN(Date.parse(s))) return esc(fallback);
    return `<time datetime="${esc(s)}">${esc(s)}</time>`;
};

function directoryDetail(m) {
    const price = m.price || {};
    const link = value => { try { const u = new URL(value); return u.protocol === 'https:' ? `<a href="${esc(u.href)}" rel="noopener noreferrer">${esc(u.host)}</a>` : '—'; } catch { return '—'; } };
    return `<div class="ex-wrap ex-narrow"><p><a href="/models">All models</a></p><h1>${esc(m.name)}</h1>
<p>${esc(m.provider_name || m.provider)} · ${esc(m.status)}${m.routing_enabled ? ' · Routing on' : ' · Routing off'}</p>
<dl><dt>Model ID</dt><dd><code>${esc(m.id)}</code></dd><dt>Version</dt><dd>${esc(m.version || 'Not listed')}</dd>
<dt>Context</dt><dd>${esc(m.context_window == null ? 'Not listed' : `${m.context_window} tokens`)}</dd>
<dt>Maximum output</dt><dd>${esc(m.max_output == null ? 'Not listed' : `${m.max_output} tokens`)}</dd>
<dt>Modalities</dt><dd>${esc((m.modalities || []).join(', ') || 'Not listed')}</dd>
<dt>Input price</dt><dd>${esc(usd(price.input_per_million))}</dd><dt>Output price</dt><dd>${esc(usd(price.output_per_million))}</dd>
<dt>Price checked</dt><dd>${when(price.checked_at)}</dd><dt>Price source</dt><dd>${link(price.source)}</dd>
<dt>Model source</dt><dd>${link(m.source)}</dd><dt>First seen</dt><dd>${when(m.first_seen_at)}</dd>
${m.retired_at ? `<dt>Retired</dt><dd>${when(m.retired_at)}</dd>` : ''}</dl>
${m.sources?.length ? `<h2>Sources</h2><ul>${m.sources.map(s => `<li>${link(s.url)} · seen ${when(s.observed_at, 'date not listed')}</li>`).join('')}</ul>` : ''}</div>`;
}
module.exports = { href, select, withLiveCatalog, directoryList, directoryDetail, providerOf };
