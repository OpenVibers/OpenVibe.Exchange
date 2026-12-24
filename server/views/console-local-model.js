'use strict';
/**
 * The owner console's Local model (plan new 243): the host's one shared local model and who used it. A row per caller
 * with its calls, seconds and refusals since AI started, this window's seconds against its budget, the time it has
 * left and its state, so the owner sees which app held the model and which one was turned away.
 *
 * Data: AI's /api/v1/admin/console/local-model (OpenVibe.AI server/budget/local-share.js report()):
 *   { local_model: 'on'|'off', budgets: 'on'|'off', ledger: 'off'|'read'|'memory'|'unreadable'|'unwritten',
 *     unwritten_seconds, window: { seconds, started_at, ends_at }, other_callers_budget_seconds, counted_since,
 *     callers: [{ caller, calls, seconds, refused, window_seconds, budget_seconds, left_seconds, state }], totals }
 * A caller is a service id, `app`, `person` or `other`, never a person's id. A field AI did not send is said, never
 * drawn as zero or "off".
 */
const kit = require('openvibe-shared/kit');

const { esc } = kit;
const isNum = (v) => v != null && v !== '' && Number.isFinite(Number(v));

/** Seconds in short words: "4.2 s", "3 min 20 s", "1 h 5 min". */
function dur(v) {
    if (!isNum(v)) return '—';
    const exact = Math.max(0, Number(v));
    if (exact < 10) return `${Number(exact.toFixed(1))} s`;
    // Rounded once, before it is split, so 1799.6 s reads "30 min", never "29 min 60 s".
    const s = Math.round(exact);
    if (s < 60) return `${s} s`;
    if (s < 3600) { const m = Math.floor(s / 60), r = s % 60; return r ? `${m} min ${r} s` : `${m} min`; }
    const mins = Math.round(s / 60), h = Math.floor(mins / 60), m = mins % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
}
const count = (v) => (isNum(v) ? Number(v).toLocaleString('en-US') : '—');
const clock = (iso) => { const d = new Date(iso); return iso && !Number.isNaN(d.getTime()) ? `${d.toISOString().slice(11, 16)} UTC` : null; };
const when = (iso) => { const d = new Date(iso); return iso && !Number.isNaN(d.getTime()) ? `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC` : null; };

const CALLERS = { app: 'Apps', person: 'People', other: 'Other callers' };
const STATES = { no_budget: ['No budget', ''], within: ['Within budget', 'ok'], spent: ['Used up', 'bad'], unchecked: ['Not checked', 'warn'] };
const LEDGER = { read: 'saved', memory: 'kept in memory only', unreadable: 'could not be read', unwritten: 'not all saved', off: 'not used' };

function useCell(r) {
    const used = dur(r.window_seconds);
    if (!isNum(r.budget_seconds)) return esc(used);
    const budget = Number(r.budget_seconds);
    const words = `${used} of ${dur(budget)}`;
    return `<span class="exc-lm-use">${budget > 0 ? kit.meter({ value: Number(r.window_seconds) || 0, max: budget, tone: 'auto', label: `${r.caller} this window`, text: words }) : ''}<span>${esc(words)}</span></span>`;
}

function stateCell(state) {
    const [text, tone] = STATES[state] || [state ? String(state) : 'Not said', state ? '' : 'warn'];
    return kit.badge(text, tone);
}

function localModelSection(data = {}) {
    const said = data && (data.local_model === 'on' || data.local_model === 'off') && Array.isArray(data.callers);
    const head = '<header class="exc-head"><h2>Local model</h2><p>The one local model every app shares: who used it, who was turned away, and what each has left this window.</p></header>';
    if (!said) return `<div class="exc exc-lm">${head}${kit.notice({ kind: 'warn', text: 'OpenVibe.AI sent no local model report. Try again in a minute; the raw answer is below.' })}</div>`;
    const w = data.window || {};
    const t = data.totals || {};
    const facts = [
        ['Model', data.local_model === 'on' ? kit.badge('On', 'ok') : kit.badge('Off')],
        ['Budgets', data.budgets === 'on' ? kit.badge('On', 'ok') : data.budgets === 'off' ? kit.badge('Off') : kit.badge('Not said', 'warn')],
        ['Saved time', esc(LEDGER[data.ledger] || 'not said')],
        ['Window', isNum(w.seconds) ? esc(`${dur(w.seconds)}${clock(w.ends_at) ? `, ends ${clock(w.ends_at)}` : ''}`) : 'not said'],
        ...(isNum(data.other_callers_budget_seconds) ? [['Anyone else', esc(`${dur(data.other_callers_budget_seconds)} a window`)]] : []),
    ].map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('');
    const notes = [];
    if (data.local_model === 'off') notes.push(kit.notice({ kind: 'info', text: 'No local model is set up on OpenVibe.AI, so nothing runs on it.' }));
    if (data.budgets === 'off') notes.push(kit.notice({ kind: 'info', text: 'No budgets are set: every caller may use the model. AI_LOCAL_LLM_CALLER_BUDGETS on OpenVibe.AI sets them.' }));
    if (data.ledger === 'unreadable') notes.push(kit.notice({ kind: 'warn', text: 'The saved time could not be read, so callers with a budget are turned away until it can.' }));
    if (data.ledger === 'unwritten' || Number(data.unwritten_seconds) > 0) notes.push(kit.notice({ kind: 'warn', text: `${dur(data.unwritten_seconds)} of used time is not saved yet; a restart now would forget it.` }));
    const rows = data.callers.filter((r) => r && r.caller).map((r) => ({
        caller: CALLERS[r.caller] || String(r.caller), calls: count(r.calls), seconds: dur(r.seconds), refused: count(r.refused),
        use: useCell(r), left: isNum(r.budget_seconds) ? dur(r.left_seconds) : '—', state: stateCell(r.state),
    }));
    const table = kit.table({
        label: 'Each caller of the local model',
        columns: [{ key: 'caller', label: 'Caller', primary: true }, { key: 'calls', label: 'Calls' }, { key: 'seconds', label: 'Time used' },
            { key: 'refused', label: 'Turned away' }, { key: 'use', label: 'This window', html: true }, { key: 'left', label: 'Left' }, { key: 'state', label: 'State', html: true }],
        rows, empty: 'No app has used the local model since OpenVibe.AI started.',
    });
    const since = when(data.counted_since);
    return `<div class="exc exc-lm">${head}
<dl class="exc-lm-facts">${facts}</dl>${notes.join('')}
${kit.stats([[count(t.calls), 'Calls'], [dur(t.seconds), 'Time used'], [count(t.refused), 'Turned away']], { label: 'All callers' })}
${table}
<p class="exc-note">${esc(since ? `Calls, time used and turned away count from ${since}, when OpenVibe.AI last started. This window counts from ${when(w.started_at) || 'its start'}.` : 'OpenVibe.AI did not say when it started counting.')}</p>
</div>`;
}

module.exports = { localModelSection, dur };
