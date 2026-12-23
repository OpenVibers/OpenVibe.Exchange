'use strict';
/**
 * The owner console's Runs, designed (12-09, UI note #295: the section printed its JSON, 38 internal ids on the page).
 * A list of AI runs with what a person needs to read them: when, the task, who asked (in words: a service by its name,
 * otherwise a person, an app or a project), the model, how it went, tokens, cost and the problem. A run's id is only in
 * its link. A run opens as a summary of the same, with its input and output below.
 *
 * Data: AI's /api/v1/admin/console/runs ({ rows, next, filters, facets, invalid_filters }) and
 * /api/v1/admin/console/run ({ run, input, output, requests }); a run's Billing readings (run.explain.usage_readings)
 * read as where each one is (views/console-billing.js).
 */
const { esc } = require('../render/html');
const { runReadings } = require('./console-billing');

const STATUS = {
    succeeded: ['Worked', 'ok'], cached: ['From the cache', 'ok'], running: ['Running', 'warn'], queued: ['Waiting', 'warn'],
    failed: ['Failed', 'bad'], cancelled: ['Cancelled', ''],
};
const tag = (text, tone = '') => `<span class="exc-tag${tone ? ` is-${tone}` : ''}">${esc(text)}</span>`;
const statusTag = (s) => { const [t, tone] = STATUS[s] || [s || 'Unknown', '']; return tag(t, tone); };
const n = (v) => (v == null || !Number.isFinite(Number(v)) ? '' : Number(v).toLocaleString('en-US'));
const money = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '' : Number(v) === 0 ? 'Free' : `$${Number(v) >= 0.1 ? Number(v).toFixed(2) : String(Number(Number(v).toPrecision(2)))}`);
const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC'; };

/** Who asked, in words: a service by its name; otherwise what kind of caller it was, never its id. */
function asker(type, id) {
    if (type === 'service') return String(id || 'a service');
    if (type === 'user') return 'a person';
    if (type === 'app') return 'an app';
    if (type === 'project') return 'a project';
    return type ? String(type) : '';
}
const model = (r) => [r.provider_key, r.model_key].filter(Boolean).join(' · ');

function filtersForm(f = {}, facets = {}) {
    const opt = (v, label, on) => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(label)}</option>`;
    const statuses = ['', ...Object.keys(STATUS)].map((s) => opt(s, s ? STATUS[s][0] : 'Any', f.status === s)).join('');
    const workflows = ['', ...(facets.workflows || [])].map((w) => opt(w, w || 'Any task', f.workflow === w)).join('');
    const services = ['', ...new Set((facets.requesters || []).filter((r) => r.startsWith('service:')).map((r) => r.slice(8)))].map((s) => opt(s, s || 'Anyone', f.requester === s)).join('');
    return `<form class="exc-filters" method="get" action="/console/runs">
<label>Status <select name="status">${statuses}</select></label>
<label>Task <select name="workflow">${workflows}</select></label>
<label>Asked by <select name="requester">${services}</select></label>
<label>From <input type="date" name="from" value="${esc(f.from || '')}"></label>
<label>To <input type="date" name="to" value="${esc(f.to || '')}"></label>
<button class="ovk-btn ovk-btn--quiet" type="submit">Show</button></form>`;
}

function listView(data) {
    const rows = Array.isArray(data.rows) ? data.rows : [];
    const f = data.filters || {};
    const bad = Array.isArray(data.invalid_filters) && data.invalid_filters.length ? `<p class="exc-quiet" role="alert">Not understood: ${esc(data.invalid_filters.join(', '))}.</p>` : '';
    const keep = new URLSearchParams(Object.entries(f).filter(([k, v]) => v && k !== 'before'));
    const more = data.next ? `<p><a class="ovk-btn ovk-btn--quiet" href="/console/runs?${esc(new URLSearchParams([...keep, ['before', data.next]]).toString())}">Older runs</a></p>` : '';
    const table = rows.length ? `<div class="exc-scroll"><table class="exc-runs"><caption>Runs, newest first</caption>
<thead><tr><th>When</th><th>Task</th><th>Asked by</th><th>Model</th><th>How it went</th><th>Tokens in / out</th><th>Cost</th><th>Problem</th></tr></thead><tbody>
${rows.map((r) => `<tr><td><a href="/console/runs/${encodeURIComponent(r.id)}">${esc(when(r.created_at))}</a></td><td>${esc(r.workflow_key || '')}</td><td>${esc(asker(r.requester_type, r.requester_id))}</td><td>${esc(model(r))}${r.fallback_used ? ' ' + tag('fallback', 'warn') : ''}</td><td>${statusTag(r.status)}</td><td>${n(r.tokens_in)} / ${n(r.tokens_out)}</td><td>${esc(money(r.cost_usd))}</td><td>${esc(r.error_code || '')}</td></tr>`).join('')}
</tbody></table></div>` : '<p class="exc-quiet">No runs match.</p>';
    return `${filtersForm(f, data.facets || {})}${bad}${table}${more}`;
}

/** AI's run is nested (workflow.key, usage.tokens_in, provenance.provider, error.code); a list row is flat. Read both. */
function flatRun(x) {
    const u = x.usage || {}, p = x.provenance || {};
    return { ...x, workflow_key: x.workflow_key || (x.workflow && x.workflow.key), requester_type: x.requester_type || (x.requester && x.requester.type),
        requester_id: x.requester_id || (x.requester && x.requester.id), provider_key: x.provider_key || p.provider, model_key: x.model_key || p.model,
        fallback_used: x.fallback_used || p.fallback_used, attempts: x.attempts ?? u.attempts, tokens_in: x.tokens_in ?? u.tokens_in,
        tokens_out: x.tokens_out ?? u.tokens_out, cost_usd: x.cost_usd ?? u.cost_usd, error_code: x.error_code || (x.error && x.error.code) };
}

function runView(data) {
    const r = data.run ? flatRun(data.run) : null;
    if (!r) return '<p class="exc-quiet">No such run.</p>';
    const row = (k, v) => (v === '' || v == null ? '' : `<dt>${esc(k)}</dt><dd>${v}</dd>`);
    return `<p><a href="/console/runs">All runs</a></p><dl class="exc-run">
${row('How it went', statusTag(r.status))}${row('Task', esc(r.workflow_key || ''))}${row('Asked by', esc(asker(r.requester_type, r.requester_id)))}
${row('Model', esc(model(r)))}${row('Attempts', esc(n(r.attempts)))}${row('Tokens in / out', `${n(r.tokens_in)} / ${n(r.tokens_out)}`)}
${row('Cost', esc(money(r.cost_usd)))}${row('Problem', esc(r.error_code || ''))}${row('Started', esc(when(r.created_at)))}${row('Finished', esc(when(r.finished_at)))}</dl>
${runReadings(r)}`;
}

function runsSection(data = {}) {
    return data && Object.prototype.hasOwnProperty.call(data, 'run') ? runView(data) : listView(data);
}

module.exports = { runsSection, asker };
