'use strict';

const { esc } = require('../render/html');
const designed = require('./console-ai');
const { reviewQueue } = require('./console-abuse');

const SECTIONS = [
    ['Overview', '/console'], ['Setup', '/console/setup'], ['Defaults', '/console/defaults'], ['Images', '/console/images'], ['Credits', '/console/credits'], ['Orientation', '/console/orientation'], ['GPU supply', '/console/supply'], ['Providers', '/console/providers'], ['Models', '/console/models'],
    ['Routes', '/console/routes'], ['Templates', '/console/templates'], ['Workflows', '/console/workflows'],
    ['Runs', '/console/runs'], ['Quotas', '/console/quotas'], ['Usage', '/console/usage'], ['Local model', '/console/local-model'],
    ['Cache', '/console/cache'], ['GPUs', '/console/gpus'], ['Price book', '/console/pricebook'],
    ['Exchange', '/console/exchange'], ['Abuse', '/console/abuse'], ['Audit', '/console/audit'], ['Glossary', '/console/glossary'], ['Model syncs', '/console/sync'], ['Provider order', '/console/orders'],
];

// A key that may hold a credential is printed "[hidden]". Token *counts* share the word (AI's usage and run reads:
// tokens_in, input_tokens, max_tokens …) and read "[hidden]" too (12-10, UI note #453), so these names, compared
// without case, "_" or "-", pass when their value is a number (or an object of numbers only). A real token (token,
// access_token, session_token, refresh_token …) is never on this list.
const SECRET_KEY = /secret|token|cookie|api.?key|credential_value/i;
const TOKEN_COUNTS = new Set([
    'tokens', 'tokensin', 'tokensout', 'tokenscached', 'tokenstotal', 'tokensused', 'tokenspersecond',
    'inputtokens', 'outputtokens', 'cachedtokens', 'totaltokens', 'maxtokens', 'maxoutputtokens', 'maxinputtokens',
    'prompttokens', 'completiontokens', 'reasoningtokens', 'contexttokens', 'cachedreadtokens', 'cachereadtokens',
    'cachewritetokens', 'cachecreationinputtokens', 'cachereadinputtokens', 'maxcompletiontokens',
]);
const isCount = (key) => TOKEN_COUNTS.has(String(key).toLowerCase().replace(/[_-]/g, ''));
const countValue = (v) => (v == null || typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)));
function safe(value) {
    if (Array.isArray(value)) return value.map(safe);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
        if (!SECRET_KEY.test(key)) return [key, safe(item)];
        if (isCount(key) && countValue(item)) return [key, item];
        if (isCount(key) && item && typeof item === 'object' && !Array.isArray(item) && Object.values(item).every(countValue)) return [key, item];
        return [key, '[hidden]'];
    }));
}

// The raw JSON goes in the page only while it is small (12-13, Codex's admin review: Providers and Models put ~11 MB of
// pretty-printed JSON in the page, which stalled the browser and its tools). Above this it is a link to the same data,
// scrubbed, on its own (GET /console/data/:section).
const INLINE_JSON_MAX = 64 * 1024;
// The Models page is one provider's page (plan 239), so its JSON link asks for that page (provider, page, search), not
// the whole catalogue: the read that timed out. The provider, page and search are AI's answer, else what was asked.
function dataQuery(section, data) {
    if (section !== 'models' || !data || typeof data !== 'object') return '';
    const text = (...v) => { const x = v.find((y) => typeof y === 'string' && y.trim()); return x ? x.trim().slice(0, 80) : ''; };
    const params = new URLSearchParams();
    const provider = text(data.provider, data.selected_provider);
    if (provider) params.set('provider', provider);
    const page = [data.page, data.models_page].filter((v) => v != null && v !== '').map(Number).find((n) => Number.isInteger(n) && n >= 1);
    if (page > 1) params.set('page', String(Math.min(1000, page)));
    const q = text(data.q, data.models_q);
    if (q) params.set('q', q);
    const query = String(params);
    return query ? `?${query}` : '';
}
function rawJson(section, json, fold, query = '') {
    if (json.length <= INLINE_JSON_MAX) {
        return fold ? `<details class="exc-fold exc-raw"><summary>The data as JSON (${esc(String(json.length))} characters)</summary><pre><code>${json}</code></pre></details>` : `<pre><code>${json}</code></pre>`;
    }
    const size = json.length >= 1048576 ? `${(json.length / 1048576).toFixed(1)} MB` : `${Math.round(json.length / 1024)} KB`;
    return `<p class="exc-fold exc-raw">The data as JSON is ${size}, too much to put in this page: <a href="/console/data/${encodeURIComponent(section)}${esc(query)}">open it on its own</a>.</p>`;
}

/** The console's section tabs alone, for a page drawn by its own view (Defaults, Images): the active one scrolled into view. */
function consoleNav(section) {
    const active = `/console${section === 'overview' ? '' : `/${section}`}`;
    const nav = SECTIONS.map(([label, href]) => `<a class="ex-console-tab${active === href ? ' is-active' : ''}" href="${href}">${label}</a>`).join('');
    return `<div class="ex-wrap ex-console ex-console-navwrap"><nav class="ex-console-nav" data-ov-scroll="strip" aria-label="AI console">${nav}</nav><script>(function(){var a=document.querySelector('.ex-console-tab.is-active');if(a&&a.scrollIntoView)a.scrollIntoView({block:'nearest',inline:'center'});})();</script></div>`;
}

function consolePage({ section = 'overview', data = {}, error = null, review, viewerSubject = null, notice = null }) {
    const active = `/console${section === 'overview' ? '' : `/${section}`}`;
    const nav = SECTIONS.map(([label, href]) => `<a class="ex-console-tab${active === href ? ' is-active' : ''}" href="${href}">${label}</a>`).join('');
    const json = esc(JSON.stringify(safe(data), null, 2));
    let actions = '';
    if (section === 'orders' && Array.isArray(data.orders)) actions = data.orders.map(order => `<form class="ovk-form" method="post" action="/console/orders/${encodeURIComponent(order.capability)}"><h2>${esc(order.capability)}</h2><label>Use this order<select name="enabled"><option value="0"${order.enabled ? '' : ' selected'}>Off</option><option value="1"${order.enabled ? ' selected' : ''}>On</option></select></label><label>Provider and model choices<textarea name="choices" rows="6" required>${esc(JSON.stringify(order.choices || [], null, 2))}</textarea></label><p>First healthy choice answers. An empty enabled array allows no provider. Version ${esc(order.version || 'none')}.</p><button class="ovk-btn ovk-btn--primary" type="submit">Save order</button></form>`).join('');

    if (section === 'providers' && Array.isArray(data.providers)) actions = data.providers.map((p) => {
        const key = encodeURIComponent(p.key || '');
        const next = p.status === 'disabled' ? 'active' : 'disabled';
        return `<form class="ex-console-action" method="post" action="/console/providers/${key}/status"><input type="hidden" name="status" value="${next}"><button class="ovk-btn ovk-btn--quiet" type="submit">${next === 'active' ? 'Enable' : 'Disable'} ${esc(p.key || 'provider')}</button></form><form class="ex-console-action" method="post" action="/console/providers/${key}/reset"><button class="ovk-btn ovk-btn--quiet" type="submit">Reset circuit</button></form><form class="ex-console-action" method="post" action="/console/providers/${key}/key"><label>Replace ${esc(p.key || 'provider')} key<input type="password" name="api_key" autocomplete="new-password" minlength="8" maxlength="400" required></label><button class="ovk-btn ovk-btn--quiet" type="submit">Save key</button></form>`;
    }).join('');
    if (section === 'providers') actions += `<form class="ovk-form ex-console-action" method="post" action="/console/providers"><h3>Add provider</h3><label>Preset<select name="preset"><option value="custom">OpenAI-compatible</option><option value="anthropic">Anthropic</option><option value="openai">OpenAI</option></select></label><label>Provider ID<input name="key" required minlength="2" maxlength="41" pattern="[a-z0-9][a-z0-9._-]+"></label><label>Display name<input name="display_name" maxlength="80"></label><label>Base URL<input name="base_url" type="url" required placeholder="https://api.example.com/v1"></label><label>Default model<input name="default_model" maxlength="256"></label><label>Provider API key<input name="api_key" type="password" autocomplete="new-password" required minlength="8" maxlength="400"></label><label><input name="vision" type="checkbox" value="1"> Supports vision</label><button class="ovk-btn ovk-btn--primary" type="submit">Add provider</button></form><form class="ovk-form ex-console-quota" method="post" action="/console/provider-credits"><h3>Record prepaid credit</h3><label>Provider<select name="provider"><option>anthropic</option><option>openai</option></select></label><label>Kind<select name="kind"><option>promotional</option><option>purchased</option></select></label><label>Amount USD<input name="amount_usd" type="number" min="0" step="0.01" required></label><label>As of<input name="as_of" type="date" required></label><label>Remaining USD<input name="remaining_as_of_usd" type="number" min="0" step="0.01"></label><label>Applies to<input name="applies_to" maxlength="200"></label><button class="ovk-btn ovk-btn--primary" type="submit">Save credit</button></form><form class="ovk-form ex-console-action" method="post" action="/console/provider-credit-preference"><h3>Promotional credit preference</h3><label>Provider<select name="provider"><option>anthropic</option><option>openai</option></select></label><label>Use promotional credit first<select name="enabled"><option value="1">Yes</option><option value="0">No</option></select></label><label>Minimum remaining USD<input name="floor_usd" type="number" min="0" step="0.01" value="5"></label><button class="ovk-btn ovk-btn--quiet" type="submit">Save preference</button></form><form class="ovk-form ex-console-action" method="post" action="/console/provider-session-credentials"><h3>Provider account session</h3><label>Provider<select name="provider"><option>anthropic</option><option>openai</option></select></label><label>Session cookie<input name="cookie" type="password" autocomplete="new-password" required minlength="16" maxlength="4096"></label><label>Label<input name="label" maxlength="80"></label><label>Anthropic organization ID<input name="org_id" placeholder="UUID"></label><button class="ovk-btn ovk-btn--quiet" type="submit">Save session</button></form>`;
    if (section === 'providers' && Array.isArray(data.session_credentials)) actions += data.session_credentials.map((c) => `<form class="ex-console-action" method="post" action="/console/provider-session-credentials/${encodeURIComponent(c.id)}/remove"><span>${esc(c.provider)} · ${esc(c.label || c.id)} · ${c.expired ? 'expired' : 'saved'}</span><button class="ovk-btn ovk-btn--quiet" type="submit">Remove session</button></form>`).join('');
    if (section === 'providers') actions += designed.creditPlansPanel(data);
    if (section === 'models' && Array.isArray(data.models)) actions = data.models.map((m) => `<form class="ex-console-action" method="post" action="/console/models/${encodeURIComponent(m.provider)}/${encodeURIComponent(m.model || m.id)}/status"><label>Status for ${esc(m.provider)}/${esc(m.model || m.id)} <select name="status"><option value="active">Active</option><option value="disabled">Disabled</option></select></label><button class="ovk-btn ovk-btn--quiet" type="submit">Save status</button></form>`).join('');
    if (section === 'workflows' && Array.isArray(data.workflows)) actions = data.workflows.flatMap((w) => (w.versions || []).map((v) => `<form class="ex-console-action" method="post" action="/console/workflows/${encodeURIComponent(w.key)}/versions/${encodeURIComponent(v.version)}/status"><label>Status for ${esc(w.key)} v${esc(v.version)} <select name="status"><option value="active">Active</option><option value="disabled">Disabled</option></select></label><button class="ovk-btn ovk-btn--quiet" type="submit">Save status</button></form>`)).join('');
    if (section === 'workflows' && data.workflow && Array.isArray(data.versions)) actions = data.versions.map((v) => `<form class="ex-console-action" method="post" action="/console/workflows/${encodeURIComponent(data.workflow.key)}/versions/${encodeURIComponent(v.version)}/status"><label>Status for ${esc(data.workflow.key)} v${esc(v.version)} <select name="status"><option value="active">Active</option><option value="disabled">Disabled</option></select></label><button class="ovk-btn ovk-btn--quiet" type="submit">Save status</button></form>`).join('');
    if (section === 'quotas') actions = `<form class="ovk-form ex-console-quota" method="post" action="/console/quotas"><label>Scope type<input name="scope_type" required value="service"></label><label>Scope ID<input name="scope_id" required></label><label>Window<select name="window"><option>day</option><option>month</option></select></label><label>Max requests<input name="max_requests" type="number" min="0"></label><label>Max tokens<input name="max_tokens" type="number" min="0"></label><label>Max cost USD<input name="max_cost_usd" type="number" min="0" step="0.01"></label><button class="ovk-btn ovk-btn--primary" type="submit">Save quota</button></form>`;
    if (section === 'cache') actions = `<form class="ex-console-action" method="post" action="/console/cache/purge"><label>Workflow (optional)<input name="workflow"></label><button class="ovk-btn ovk-btn--quiet" type="submit">Purge cache</button></form>`;
    if (section === 'gpus' && data.state && Array.isArray(data.state.models)) actions = data.state.models.map((m) => `<form class="ex-console-action" method="post" action="/console/gpus/${encodeURIComponent(m.key)}/launch"><button class="ovk-btn ovk-btn--quiet" type="submit">Request ${esc(m.display_name || m.key)}</button></form><form class="ex-console-action" method="post" action="/console/gpus/${encodeURIComponent(m.key)}/stop"><button class="ovk-btn ovk-btn--quiet" type="submit">Stop ${esc(m.display_name || m.key)}</button></form>`).join('');
    if (section === 'pricebook' && Array.isArray(data.pending)) actions = `<form class="ex-console-action" method="post" action="/console/pricebook/run"><button class="ovk-btn ovk-btn--quiet" type="submit">Read provider listings now</button></form>` + data.pending.map((c) => `<form class="ex-console-action" method="post" action="/console/pricebook/changes/${encodeURIComponent(c.id)}"><button class="ovk-btn ovk-btn--quiet" name="decision" value="approve">Approve ${esc(c.provider_key || c.model_key)}</button><button class="ovk-btn ovk-btn--quiet" name="decision" value="reject">Reject</button></form>`).join('');
    if (section === 'exchange' && data.credits && Array.isArray(data.credits.review)) actions = data.credits.review.map((c) => `<form class="ex-console-action" method="post" action="/console/exchange/credits/${encodeURIComponent(c.id)}/resolve"><button class="ovk-btn ovk-btn--quiet" type="submit">Mark ${esc(c.id)} resolved</button></form>`).join('');
    if (section === 'abuse' && review !== undefined) actions = reviewQueue(review, { viewerSubject, notice });
    if (section === 'runs') {
        const rows = Array.isArray(data.rows) ? data.rows : [];
        actions = rows.filter((run) => ['queued', 'running'].includes(run.status)).map((run) => `<form class="ex-console-action" method="post" action="/console/runs/${encodeURIComponent(run.id)}/cancel"><button class="ovk-btn ovk-btn--quiet" type="submit">Cancel ${esc(run.workflow_key || 'the run')} (${esc(String(run.created_at || '').slice(11, 16))} UTC)</button></form>`).join('');
        if (data.run && ['queued', 'running'].includes(data.run.status)) actions += `<form class="ex-console-action" method="post" action="/console/runs/${encodeURIComponent(data.run.id)}/cancel"><button class="ovk-btn ovk-btn--quiet" type="submit">Cancel run</button></form>`;
    }
    return `<div class="ex-wrap ex-page ex-console">
<header class="ex-console-head"><p class="ex-eyebrow">Owner</p><h1>AI operator console</h1><p class="ex-prose">Manage the AI router through its JSON admin API. Provider secrets are never shown here.</p></header>
<nav class="ex-console-nav" data-ov-scroll="strip" aria-label="AI console">${nav}</nav><script>(function(){var a=document.querySelector('.ex-console-tab.is-active');if(a&&a.scrollIntoView)a.scrollIntoView({block:'nearest',inline:'center'});})();</script>
${error ? `<p class="ex-console-error" role="alert">${esc(error)}</p>` : ''}
${designed.SECTIONS[section] && !error ? `<section class="ex-console-panel ex-console-panel--designed">${designed.SECTIONS[section](data)}${rawJson(section, json, true, dataQuery(section, data))}</section>` : `<section class="ex-console-panel"><h2>${esc(section[0].toUpperCase() + section.slice(1))}</h2>${actions}${rawJson(section, json, false)}</section>`}
</div>`;
}

module.exports = { INLINE_JSON_MAX, consolePage, consoleNav, SECTIONS, safe };
