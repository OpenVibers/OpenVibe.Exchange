'use strict';
/**
 * The owner console's Usage, designed (12-10, UI note #453: the section printed AI's JSON, every token count read
 * "[hidden]", and eight internal ids were on the page). What the AI router spent and for whom: the range in words
 * with its totals, a bar a day, who used it (people, projects and services by name), each workflow, and each
 * provider and model.
 *
 * Data: AI's /api/v1/admin/console/usage (OpenVibe.AI server/console/queries.js usageReport):
 *   { total, truncated, byDay, byRequester, byWorkflow, byModel, filters: { from, to, requester }, invalid_filters }
 * every group { key, requests, tokens_in, tokens_out, tokens_cached, cost_usd }; byDay newest first, the others by
 * cost. `names` is the console route's (server/console-names.js): { 'user:usr_…': { name, handle },
 * 'project:prj_…': { name } }. A requester with no name reads as plain words and a short id ("A person · usr_01KK…").
 *
 * Below the usage, AI's billing_readings and free_allowance (plan 260, views/console-billing.js): where Billing
 * readings are, and each free allowance with when it resets ("Never" for a one-time one).
 *
 * A missing cost is left out, never $0. tokens_cached is the part of tokens_in read from a cache.
 */
const { esc } = require('../render/html');
const marks = require('openvibe-shared/ai-marks');
const glyphs = require('openvibe-shared/glyphs');
const billing = require('./console-billing');

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;
const FILL_DAYS = 92;   // a range up to this long gets a row for every day, the quiet ones too

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
/** Dollars: two decimals, or two significant digits under $0.10 ($0.0023). Missing is null, never "$0". */
function money(v) {
    const n = num(v);
    if (n == null) return null;
    const a = Math.abs(n), sign = n < 0 ? '−' : '';
    if (a === 0 || a >= 0.1) return `${sign}$${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    let s = a.toFixed(Math.min(10, 1 - Math.floor(Math.log10(a))));
    s = s.replace(/(\.\d{2}\d*?)0+$/, '$1');
    return `${sign}$${s}`;
}
const count = (v) => { const n = num(v); return n == null ? null : n.toLocaleString('en-US'); };
const COMPACT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
const short = (v) => { const n = num(v); return n == null ? null : Math.abs(n) < 10000 ? n.toLocaleString('en-US') : COMPACT.format(n); };
const plural = (n, one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const glyph = (name, size = 20) => glyphs.svg(name, { size });
const mark = (name, size = 28) => marks.mark(name, { size, label: false });
const utc = (day) => new Date(`${day}T00:00:00Z`);
const dayName = (day, o) => utc(day).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
const longDay = (day, year = true) => dayName(day, { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// ── Who: a requester key in words ──
const ACRONYMS = new Set(['ai', 'api', 'asr', 'tts', 'vod', 'seo', 'llm', 'ui', 'mcp', 'gpu']);
/** service:chat → "Chat", service:media-hub → "Media Hub", service:ai → "AI". */
const serviceName = (id) => String(id || '').split(/[-_.]+/).filter(Boolean)
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ') || 'A service';
/** usr_01KKT9AC60… → "usr_01KK…": enough to tell two apart, never the whole id. */
const shortId = (id) => { const s = String(id || ''); const m = /^([a-z]+_)?(.*)$/i.exec(s); return `${m[1] || ''}${m[2].slice(0, 4)}${m[2].length > 4 ? '…' : ''}`; };
const KINDS = {
    user: { icon: 'user', word: 'A person', one: 'person', many: 'people' },
    project: { icon: 'folder', word: 'A project', one: 'project', many: 'projects' },
    service: { icon: 'server', word: 'A service', one: 'service', many: 'services' },
    app: { icon: 'window', word: 'An app', one: 'app', many: 'apps' },
    mod: { icon: 'puzzle', word: 'A module', one: 'module', many: 'modules' },
};
/** A requester key as { kind, name, sub }: the name people know, and one muted fact. */
function who(key, names = {}) {
    const k = String(key || '');
    const at = k.indexOf(':');
    const kind = at > 0 ? k.slice(0, at) : (/^[a-z][a-z0-9-]{1,39}$/.test(k) ? 'service' : '');
    const id = at > 0 ? k.slice(at + 1) : k;
    const known = names[k] || (kind === 'service' ? names[`service:${id}`] : null);
    if (kind === 'service') return { kind, name: serviceName(id), sub: 'Service' };
    if (kind === 'user') return known ? { kind, name: known.name, sub: known.handle ? `@${known.handle}` : 'Person' } : { kind, name: KINDS.user.word, sub: shortId(id) };
    if (kind === 'project') return known ? { kind, name: known.name, sub: 'Project' } : { kind, name: KINDS.project.word, sub: shortId(id) };
    if (KINDS[kind]) return { kind, name: KINDS[kind].word, sub: shortId(id) };
    return { kind: '', name: k ? 'Someone else' : 'Nobody recorded', sub: k ? shortId(k) : '' };
}
const WORDS = new Set(Object.values(KINDS).map((k) => k.word).concat('Someone else'));
/** A requester in a sentence or a suggestion: "Alex (@alex)", "Chat", "a person (usr_01KK…)". */
const whoText = (w, inSentence = false) => {
    const name = inSentence && WORDS.has(w.name) ? w.name[0].toLowerCase() + w.name.slice(1) : w.name;
    return w.sub && !['Service', 'Project', 'Person'].includes(w.sub) ? `${name} (${w.sub})` : name;
};

// ── The range ──
function rangeOf(data) {
    const f = data.filters || {};
    const bad = new Set(Array.isArray(data.invalid_filters) ? data.invalid_filters : []);
    const from = DAY_RE.test(f.from || '') && !bad.has('from') ? f.from : null;
    const to = DAY_RE.test(f.to || '') && !bad.has('to') ? f.to : null;
    const requester = f.requester && !bad.has('requester') ? String(f.requester) : null;
    const days = from && to ? Math.round((utc(to) - utc(from)) / DAY_MS) + 1 : null;
    return { f, bad, from, to, requester, days };
}
const href = (q) => {
    const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
    return `/console/usage${qs ? `?${qs}` : ''}`;
};
function rangeWords(r) {
    const sameYear = r.from && r.to && r.from.slice(0, 4) === r.to.slice(0, 4);
    if (r.from && r.to) {
        if (r.from === r.to) return `on ${dayName(r.from, { weekday: 'long' })} ${longDay(r.from)}`;
        if (r.days > 0) return `over ${plural(r.days, 'day')}, ${longDay(r.from, !sameYear)} to ${longDay(r.to)}`;
        return `from ${longDay(r.from)} to ${longDay(r.to)}`;
    }
    if (r.from) return `from ${longDay(r.from)} on`;
    if (r.to) return `up to ${longDay(r.to)}`;
    return 'on every day on record';
}

// ── Parts ──
function stats(total) {
    const cost = money(total.cost_usd);
    const requests = num(total.requests);
    const per = requests > 0 && num(total.cost_usd) != null ? money(num(total.cost_usd) / requests) : null;
    const items = [
        cost && ['Cost', cost, ''],
        requests != null && ['Requests', count(requests), requests > 0 && Number.isInteger(requests) ? ` data-ov-ticker="${requests}"` : ''],
        num(total.tokens_in) != null && ['Tokens in', short(total.tokens_in), '', count(total.tokens_in)],
        num(total.tokens_out) != null && ['Tokens out', short(total.tokens_out), '', count(total.tokens_out)],
        num(total.tokens_cached) != null && ['Cached input', short(total.tokens_cached), '', count(total.tokens_cached)],
        per && ['Per request', per, ''],
    ].filter(Boolean);
    return `<dl class="exc-stats exc-usage-stats">${items.map(([label, value, attr, full]) => `<div><dt>${esc(label)}</dt><dd${attr}${full && full !== value ? ` title="${esc(full)}"` : ''}>${esc(value)}</dd></div>`).join('')}</dl>`;
}

function filtersForm(r, requesters, names, today, filtered) {
    const keep = { requester: r.requester };
    const quick = [
        ['Today', today, today],
        ['Last 7 days', isoDay(utc(today) - 6 * DAY_MS), today],
        ['Last 30 days', isoDay(utc(today) - 29 * DAY_MS), today],
    ].map(([label, from, to]) => {
        const on = r.from === from && r.to === to;
        return `<a class="exc-usage-chip${on ? ' is-on' : ''}" href="${esc(href({ from, to, ...keep }))}"${on ? ' aria-current="true"' : ''}>${esc(label)}</a>`;
    }).join('');
    // A chosen requester shows by name, never as its key (which rides along hidden); × goes back to everyone.
    const whoField = filtered
        ? `<div class="exc-usage-field exc-usage-picked"><span>Who</span><p><input type="hidden" name="requester" value="${esc(r.f.requester)}"><span class="exc-usage-ico" aria-hidden="true">${glyph(KINDS[filtered.kind] ? KINDS[filtered.kind].icon : 'circle')}</span><b>${esc(whoText(filtered))}</b><a href="${esc(href({ from: r.from, to: r.to }))}" aria-label="Show everyone" title="Show everyone">${glyph('close', 26)}</a></p></div>`
        : `<label class="exc-usage-field"><span>Who</span><input name="requester" value="${esc(r.f.requester || '')}" list="exc-usage-who-list" autocomplete="off" spellcheck="false" placeholder="Everyone, or a service such as chat"></label>`;
    const options = requesters.map((key) => `<option value="${esc(key)}" label="${esc(whoText(who(key, names)))}"></option>`).join('');
    return `<form class="exc-filters exc-usage-form" method="get" action="/console/usage">
<label><span>From</span><input type="date" name="from" value="${esc(r.f.from || '')}"></label>
<label><span>To</span><input type="date" name="to" value="${esc(r.f.to || '')}"></label>
${whoField}
${filtered ? '' : `<datalist id="exc-usage-who-list">${options}</datalist>`}
<button class="ovk-btn ovk-btn--primary" type="submit">${glyph('filter', 18)}<span>Show</span></button>
</form>
<nav class="exc-usage-quick" aria-label="Quick ranges">${quick}</nav>`;
}

function notes(data, r) {
    const out = [];
    const typed = (k) => (r.f[k] ? ` “${esc(String(r.f[k]).slice(0, 60))}”` : '');
    if (r.bad.has('from')) out.push(`The From date${typed('from')} was not understood, so the range has no first day.`);
    if (r.bad.has('to')) out.push(`The To date${typed('to')} was not understood, so the range runs to the latest day.`);
    if (r.bad.has('requester')) out.push(`The Who field${typed('requester')} was not understood, so this shows everyone. Use a service name such as chat, or a key such as user:usr_…`);
    if (data.truncated) out.push('There is more use in this range than one page of AI\'s report holds (1,000 daily rows, newest first), so the oldest days and these totals are short. Narrow the range to see all of it.');
    if (!out.length) return '';
    return `<div class="exc-usage-notes" role="status">${out.map((t) => `<p class="exc-usage-note">${glyph('info', 18)}<span>${t}</span></p>`).join('')}</div>`;
}

function daysSection(data, r) {
    const rows = Array.isArray(data.byDay) ? data.byDay.filter((d) => d && DAY_RE.test(String(d.key))) : [];
    const byKey = new Map(rows.map((d) => [d.key, d]));
    let list = rows;
    // Every day of a short range, newest first: a quiet day is a real zero (AI keeps no row for it). A cut-off
    // report (truncated) is not filled: its missing days are unknown, not quiet.
    if (r.from && r.to && r.days > 0 && r.days <= FILL_DAYS && !data.truncated) {
        list = [];
        for (let t = utc(r.to).getTime(); t >= utc(r.from).getTime(); t -= DAY_MS) list.push(byKey.get(isoDay(t)) || { key: isoDay(t), requests: 0, quiet: true });
    }
    if (!list.length) return '';
    const costs = list.map((d) => num(d.cost_usd) || 0);
    const byCost = Math.max(...costs) > 0;
    const top = byCost ? Math.max(...costs) : Math.max(1, ...list.map((d) => num(d.requests) || 0));
    const busiest = list.reduce((a, d) => (((byCost ? num(d.cost_usd) : num(d.requests)) || 0) > ((byCost ? num(a.cost_usd) : num(a.requests)) || 0) ? d : a), list[0]);
    const items = list.map((d, i) => {
        const v = (byCost ? num(d.cost_usd) : num(d.requests)) || 0;
        const w = v > 0 ? Math.max(1.5, (v / top) * 100) : 0;
        const cost = money(d.cost_usd);
        const fig = d.quiet || !num(d.requests)
            ? '<span class="exc-usage-dayfig is-quiet"><small>No requests</small></span>'
            : `<span class="exc-usage-dayfig">${cost ? `<b>${esc(cost)}</b>` : ''}<small>${esc(plural(num(d.requests), 'request'))}</small></span>`;
        return `<li class="exc-usage-day${d.quiet ? ' is-quiet' : ''}${d === busiest && v > 0 ? ' is-top' : ''}" style="--i:${Math.min(i, 12)}"><span class="exc-usage-date"><b>${esc(dayName(d.key, { weekday: 'short' }))}</b> ${esc(dayName(d.key, { day: 'numeric', month: 'short' }))}</span><span class="exc-usage-bar" aria-hidden="true"><i style="--w:${w.toFixed(1)}%"></i></span>${fig}</li>`;
    }).join('');
    return `<section class="exc-sec" data-ov-reveal><h3>${glyph('calendar')} By day <span class="exc-n">${list.length}</span></h3>
<p class="exc-note">Newest first. ${byCost ? 'Each bar is the day\'s cost' : 'Nothing cost money, so each bar is the day\'s requests'}, against the busiest day${busiest ? ` (${esc(longDay(busiest.key, false))})` : ''}.</p>
<ol class="exc-usage-days">${items}</ol></section>`;
}

const shareOf = (row, total, byCost) => {
    const v = byCost ? num(row.cost_usd) : num(row.requests);
    const t = byCost ? num(total.cost_usd) : num(total.requests);
    return v != null && t > 0 ? Math.max(0, Math.min(100, (v / t) * 100)) : null;
};
const pct = (p) => (p == null ? '' : p >= 10 || p === 0 ? `${Math.round(p)}%` : p < 0.1 ? '<0.1%' : `${p.toFixed(1)}%`);
const meter = (p, label) => (p == null ? '' : `<span class="exc-meter exc-usage-meter" role="img" aria-label="${esc(label)}"><span class="is-used" style="width:${p.toFixed(1)}%"></span></span>`);

function whoSection(data, r, names, total, byCost) {
    const rows = Array.isArray(data.byRequester) ? data.byRequester.filter(Boolean) : [];
    if (!rows.length) return '';
    const people = rows.map((row) => ({ row, w: who(row.key, names) }));
    const counts = {};
    for (const { w } of people) counts[w.kind] = (counts[w.kind] || 0) + 1;
    const summary = Object.entries(KINDS).filter(([k]) => counts[k]).map(([k, v]) => plural(counts[k], v.one, v.many))
        .concat(counts[''] ? [plural(counts[''], 'other')] : []);
    const items = people.map(({ row, w }, i) => {
        const share = shareOf(row, total, byCost);
        const cost = money(row.cost_usd);
        const tokens = [short(row.tokens_in) && `${short(row.tokens_in)} in`, short(row.tokens_out) && `${short(row.tokens_out)} out`].filter(Boolean).join(' · ');
        const requests = num(row.requests);
        const link = href({ from: r.from, to: r.to, requester: row.key });
        const current = r.requester && (r.requester === row.key || `service:${r.requester}` === row.key);
        return `<li style="--i:${Math.min(i, 12)}"><a class="exc-usage-row" href="${esc(link)}"${current ? ' aria-current="true"' : ''}>
  <span class="exc-usage-ico" aria-hidden="true">${glyph(KINDS[w.kind] ? KINDS[w.kind].icon : 'circle', 24)}</span>
  <span class="exc-usage-name"><b>${esc(w.name)}</b><small>${esc(w.sub)}</small></span>
  <span class="exc-usage-facts"><span class="exc-usage-req">${requests == null ? '' : `${esc(count(requests))}<span class="exc-usage-unit"> ${requests === 1 ? 'request' : 'requests'}</span>`}</span><span class="exc-usage-tok">${esc(tokens)}</span></span>
  <span class="exc-usage-cost">${cost ? `<b>${esc(cost)}</b>` : ''}</span>
  <span class="exc-usage-share">${meter(share, `${pct(share)} of the ${byCost ? 'cost' : 'requests'}`)}<small>${esc(pct(share))}</small></span>
</a></li>`;
    }).join('');
    return `<section class="exc-sec" data-ov-reveal><h3>${glyph('group')} Who used it <span class="exc-n">${rows.length}</span></h3>
<p class="exc-note">${esc(summary.join(', '))}, by cost. Open one to see only theirs.</p>
<div class="exc-usage-who"><div class="exc-usage-whohead" aria-hidden="true"><span></span><span>Who</span><span>Requests</span><span>Tokens in · out</span><span>Cost</span><span>Share of ${byCost ? 'cost' : 'requests'}</span></div>
<ol class="exc-usage-rows">${items}</ol></div></section>`;
}

function groupTable({ title, icon, rows, total, byCost, first, label }) {
    if (!rows.length) return '';
    const body = rows.map((row) => {
        const share = shareOf(row, total, byCost);
        const cell = (lbl, v, cls = 'is-num') => `<td class="${cls}" data-label="${esc(lbl)}">${v == null ? '' : esc(v)}</td>`;
        return `<tr><th scope="row" class="is-primary">${first(row)}</th>${cell('Requests', count(row.requests))}${cell('Tokens in', short(row.tokens_in))}${cell('Tokens out', short(row.tokens_out))}${cell('Cached input', short(row.tokens_cached))}<td class="is-num exc-usage-cost" data-label="Cost">${money(row.cost_usd) ? `<b>${esc(money(row.cost_usd))}</b>` : ''}</td><td class="exc-usage-sharecell" data-label="Share">${meter(share, `${pct(share)} of the ${byCost ? 'cost' : 'requests'}`)}<small>${esc(pct(share))}</small></td></tr>`;
    }).join('');
    return `<section class="exc-sec" data-ov-reveal><h3>${glyph(icon)} ${esc(title)} <span class="exc-n">${rows.length}</span></h3>
<div class="ovk-table-wrap ovk-table--stack exc-usage-table" role="region" aria-label="${esc(title)}" tabindex="0"><table class="ovk-table"><thead><tr><th scope="col">${esc(label)}</th><th scope="col" class="is-num">Requests</th><th scope="col" class="is-num">Tokens in</th><th scope="col" class="is-num">Tokens out</th><th scope="col" class="is-num">Cached input</th><th scope="col" class="is-num">Cost</th><th scope="col">Share</th></tr></thead>
<tbody>${body}</tbody></table></div></section>`;
}

function workflowCell(row) {
    const key = String(row.key || '');
    return key ? `<span class="exc-usage-key">${esc(key)}</span>` : '<span class="exc-quiet">No workflow recorded</span>';
}
function modelCell(row) {
    const key = String(row.key || '');
    const at = key.indexOf(' / ');
    const provider = (at >= 0 ? key.slice(0, at) : key).trim();
    const model = at >= 0 ? key.slice(at + 3).trim() : '';
    if (!provider && !model) return '<span class="exc-quiet">No provider recorded</span>';
    return `<span class="exc-usage-model">${mark(provider || model, 28)}<span><b>${esc(model || provider)}</b>${model ? `<small>${esc(provider || 'No provider recorded')}</small>` : ''}</span></span>`;
}

/** The Usage section. `now` sets "today" for the quick ranges (UTC, AI's days). */
function usageSection(data = {}, { now = Date.now() } = {}) {
    const names = data.names && typeof data.names === 'object' ? data.names : {};
    const r = rangeOf(data);
    const today = isoDay(now);
    const reported = Boolean(data.total && typeof data.total === 'object');
    const total = reported ? data.total : {};
    const requesters = (Array.isArray(data.byRequester) ? data.byRequester : []).map((x) => x && x.key).filter(Boolean).slice(0, 200);
    const filtered = r.requester ? who(r.requester.includes(':') ? r.requester : `service:${r.requester}`, names) : null;
    const forWhom = filtered ? `, for <b>${esc(whoText(filtered, true))}</b> only` : ', for everyone';
    const head = `<header class="exc-head exc-usage-head"><h2>Usage</h2>
<p>What the AI router served ${esc(rangeWords(r))}${forWhom}, in UTC days.</p>
${reported ? stats(total) : ''}</header>`;
    const form = filtersForm(r, requesters, names, today, filtered);
    if (!reported) {
        return `<div class="exc exc-usage">${head}${form}${notes(data, r)}<p class="exc-usage-empty">${glyph('alert-circle')}<span>AI sent no usage report. Try again in a minute; the raw answer is below.</span></p></div>`;
    }
    const empty = !num(total.requests) && !(Array.isArray(data.byDay) && data.byDay.length);
    const billed = `${billing.readingsSection(data)}${billing.allowanceSection(data, (s) => who(s, names))}`;
    if (empty) {
        return `<div class="exc exc-usage">${head}${form}${notes(data, r)}<p class="exc-usage-empty">${glyph('chart')}<span>No AI use ${esc(rangeWords(r))}${filtered ? ` by ${esc(whoText(filtered, true))}` : ''}. Try a longer range${filtered ? ' or everyone' : ''}.</span></p>${billed}</div>`;
    }
    const byCost = num(total.cost_usd) > 0;
    const workflows = Array.isArray(data.byWorkflow) ? data.byWorkflow.filter(Boolean) : [];
    const models = Array.isArray(data.byModel) ? data.byModel.filter(Boolean) : [];
    return `<div class="exc exc-usage">${head}${form}${notes(data, r)}
${daysSection(data, r)}
${whoSection(data, r, names, total, byCost)}
${groupTable({ title: 'By workflow', icon: 'steps', label: 'Workflow', rows: workflows, total, byCost, first: workflowCell })}
${groupTable({ title: 'By provider and model', icon: 'cpu', label: 'Model', rows: models, total, byCost, first: modelCell })}
${billed}
</div>`;
}

module.exports = { usageSection, money, who, serviceName, shortId };
