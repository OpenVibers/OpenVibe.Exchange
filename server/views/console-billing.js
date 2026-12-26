'use strict';
/**
 * Billing readings and the free allowance in plain words, for the console's Runs and Usage (plan 260: staff could not
 * tell a reading waiting in AI from one being sent, nor see that an allowance never resets).
 *
 * Data, from OpenVibe.AI (server/usage-samples.js, server/free-allowance.js):
 *   a run's explain.usage_readings: [{ idempotency_key, state, delivery, attempts, queued_at, sent_at, rejected_at,
 *     next_attempt_at, last_error, free_allowance_used?, missing? }]
 *   usage's billing_readings: { enabled, relay, delivery: on|held|off, counts: { queued, retrying, sent, failed },
 *     failures: [{ idempotency_key, run_id, state, delivery, attempts, queued_at, last_error }] }
 *   usage's free_allowance: [{ subject, provider, metric, period_end, free_used, free_allowance, bonus, remaining,
 *     resets: day|month|never|unknown }]
 *   usage's panels: { billing_readings, free_allowance: ok|unavailable|off }
 * A reading's key is never shown (it carries the run's id): a run opens from its link only.
 */
const { esc } = require('../render/html');

/** A word table's own entry, never Object.prototype's: AI's `constructor` or `toString` is a value this page does not know. */
const own = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined);

/** Where one reading is: [label, tone, what it means]. `queued` alone never says whether anything sends it. */
const DELIVERY = {
    sending: ['Sending', 'warn', 'On its way to Billing now.'],
    retrying: ['Retrying', 'warn', 'The last send failed. AI tries again on its own.'],
    held: ['Held in AI', 'warn', 'Nothing sends readings from this host yet. It waits in AI until sending is set up, or ends with its run.'],
    sent: ['Sent', 'ok', 'Billing has it.'],
    refused: ['Refused', 'bad', 'Billing said no. AI does not send it again.'],
    unknown: ['Not in AI', '', 'AI no longer keeps this reading. That does not mean Billing has it.'],
};
/** An older AI sends only `state`: queued, sent or failed. Queued then says nothing about sending. It also read a row
 * the outbox no longer holds as { state: 'sent', pruned: true }; a missing row is no acknowledgement (expiry removes
 * readings Billing never took), so that reads as not in AI, never as sent. */
const FROM_STATE = { sent: 'sent', failed: 'refused', unknown: 'unknown' };
const deliveryOf = (r = {}) => (own(DELIVERY, r.delivery) ? r.delivery : r.pruned || r.missing ? 'unknown'
    : own(FROM_STATE, r.state) || (r.state === 'queued' ? 'queued' : 'unknown'));
const QUEUED = ['Waiting to send', 'warn', 'AI has not said whether anything is sending it.'];
const wordsOf = (d) => DELIVERY[d] || QUEUED;

const tag = (text, tone = '') => `<span class="exc-tag${tone ? ` is-${tone}` : ''}">${esc(text)}</span>`;
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const count = (v) => { const x = num(v); return x == null ? '' : x.toLocaleString('en-US'); };
const when = (iso) => { const d = new Date(iso); return iso == null || Number.isNaN(d.getTime()) ? '' : `${d.toISOString().replace('T', ' ').slice(0, 16)} UTC`; };
const clip = (s, max = 300) => { const t = String(s || ''); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

/** The run page: each of the run's readings, where it is and what that means. '' when the run has none. */
function runReadings(run = {}) {
    const list = run.explain && Array.isArray(run.explain.usage_readings) ? run.explain.usage_readings.filter(Boolean) : [];
    if (!list.length) return '';
    const items = list.map((r, i) => {
        const [label, tone, meaning] = wordsOf(deliveryOf(r));
        const facts = [
            num(r.attempts) ? `${count(r.attempts)} ${num(r.attempts) === 1 ? 'try' : 'tries'}` : '',
            when(r.queued_at) && `made ${when(r.queued_at)}`,
            when(r.sent_at) && `sent ${when(r.sent_at)}`,
            when(r.rejected_at) && `refused ${when(r.rejected_at)}`,
            when(r.next_attempt_at) && `next try ${when(r.next_attempt_at)}`,
            num(r.free_allowance_used) != null && `${count(r.free_allowance_used)} from the free allowance`,
        ].filter(Boolean).join(' · ');
        return `<li class="exc-reading"><p><b>Reading ${i + 1}</b> ${tag(label, tone)}</p><p class="exc-note">${esc(meaning)}</p>${facts ? `<p class="exc-note">${esc(facts)}</p>` : ''}${r.last_error ? `<p class="exc-reading-err">${esc(clip(r.last_error))}</p>` : ''}</li>`;
    }).join('');
    return `<section class="exc-sec exc-readings"><h3>Billing readings <span class="exc-n">${list.length}</span></h3>
<p class="exc-note">What this run reported to Billing, and where each reading is now.</p><ul class="exc-reading-list">${items}</ul></section>`;
}

const PIPE = {
    on: ['Sending to Billing', 'ok', 'Readings go to Billing as runs finish.'],
    held: ['Held in AI', 'warn', 'AI keeps readings, but nothing on this host sends them to Billing. They wait until sending is set up, or end with their run.'],
    off: ['Off', '', 'AI makes no Billing readings here (USAGE_SAMPLES=off).'],
};
const pipeOf = (b) => (own(PIPE, b.delivery) ? b.delivery : b.relay ? 'on' : b.enabled ? 'held' : 'off');
const unavailable = (what) => `<p class="exc-usage-note">${esc(`AI did not answer for ${what} in time. The rest of the page is complete; try again in a minute.`)}</p>`;

/** The Usage page's Billing readings: the whole pipe, counts by where they are, and the last send errors. */
function readingsSection(data = {}) {
    const state = data.panels && data.panels.billing_readings;
    const b = data.billing_readings;
    if (!b || typeof b !== 'object') return state === 'unavailable' ? `<section class="exc-sec"><h3>Billing readings</h3>${unavailable('the Billing readings')}</section>` : '';
    const pipe = pipeOf(b);
    const [label, tone, meaning] = PIPE[pipe];
    const c = b.counts || {};
    // AI counts as retrying every unsent reading with a last error, whatever the pipe; only a running relay retries
    // one. With nothing sending, a reading whose earlier send failed waits like the rest (AI reads it 'held' too).
    const sending = pipe === 'on';
    const retrying = sending ? num(c.retrying) || 0 : 0;
    const waiting = num(c.queued) == null ? null : Math.max(0, num(c.queued) - retrying);
    const cells = [
        [sending ? 'Sending' : pipe === 'held' ? 'Held in AI' : 'Waiting', waiting],
        ['Retrying', sending ? num(c.retrying) : null], ['Sent', num(c.sent)], ['Refused', num(c.failed)],
    ].filter(([, v]) => v != null);
    const failures = Array.isArray(b.failures) ? b.failures.filter(Boolean) : [];
    const rows = failures.map((f) => {
        const [fl, ft] = wordsOf(deliveryOf(f));
        const run = f.run_id ? `<a href="/console/runs/${encodeURIComponent(f.run_id)}">Open the run</a>` : '<span class="exc-quiet">No run</span>';
        return `<tr><th scope="row" class="is-primary">${tag(fl, ft)}</th><td data-label="Made">${esc(when(f.queued_at))}</td><td data-label="Tries">${esc(count(f.attempts))}</td><td data-label="Error" class="exc-reading-err">${esc(clip(f.last_error, 200))}</td><td data-label="Run">${run}</td></tr>`;
    }).join('');
    return `<section class="exc-sec exc-readings"><h3>Billing readings ${tag(label, tone)}</h3>
<p class="exc-note">${esc(meaning)} Every reading AI holds now, all days.</p>
<dl class="exc-stats">${cells.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(count(v))}</dd></div>`).join('')}</dl>
${rows ? `<div class="ovk-table-wrap ovk-table--stack" role="region" aria-label="Last send errors" tabindex="0"><table class="ovk-table"><caption>Last send errors, newest first</caption><thead><tr><th scope="col">Where</th><th scope="col">Made</th><th scope="col">Tries</th><th scope="col">Error</th><th scope="col">Run</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
</section>`;
}

const METRIC = { 'input-tokens': 'Input tokens', 'cached-input-tokens': 'Cached input tokens', 'output-tokens': 'Output tokens' };
const metricWords = (m) => { const s = String(m || ''); const i = s.indexOf(':'); const k = i < 0 ? s : s.slice(0, i); return { what: own(METRIC, k) || k || 'Unknown', model: i < 0 ? '' : s.slice(i + 1) }; };
const day = (ms) => { const x = num(ms); return x == null || x >= 8.64e15 ? '' : new Date(x).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }); };
/** When an allowance starts again, in words: a one-time allowance never does. */
function resetsWords(f) {
    if (f.resets === 'never') return ['Never', 'One-time: used up, it stays used up.'];
    if (f.resets === 'day' || f.resets === 'month') return [f.resets === 'day' ? 'Each day' : 'Each month', day(f.period_end) ? `next ${day(f.period_end)}` : ''];
    return ['Unknown', 'No current price card for it.'];
}

/** The Usage page's free allowance: who used how much of which, and when it starts again. */
function allowanceSection(data = {}, who) {
    const state = data.panels && data.panels.free_allowance;
    const list = Array.isArray(data.free_allowance) ? data.free_allowance.filter(Boolean) : null;
    if (!list) {
        if (state === 'unavailable') return `<section class="exc-sec"><h3>Free allowance</h3>${unavailable('the free allowance')}</section>`;
        if (state === 'off') return '<section class="exc-sec"><h3>Free allowance</h3><p class="exc-note">This host has no free allowance.</p></section>';
        return '';
    }
    if (!list.length) return '<section class="exc-sec"><h3>Free allowance</h3><p class="exc-note">Nobody has used any free allowance this period.</p></section>';
    const rows = list.map((f) => {
        const w = who(f.subject);
        const m = metricWords(f.metric);
        const [resets, note] = resetsWords(f);
        const allowance = num(f.free_allowance) == null ? 'Unknown' : `${count(f.free_allowance)}${num(f.bonus) > 0 ? ` (${count(f.bonus)} bonus)` : ''}`;
        return `<tr><th scope="row" class="is-primary"><b>${esc(w.name)}</b> <small class="exc-quiet">${esc(w.sub)}</small></th><td data-label="Provider">${esc(f.provider || '')}</td><td data-label="What"><span>${esc(m.what)}${m.model ? ` <small class="exc-quiet">${esc(m.model)}</small>` : ''}</span></td><td data-label="Used" class="is-num">${esc(count(f.free_used))}</td><td data-label="Allowance" class="is-num">${esc(allowance)}</td><td data-label="Left" class="is-num">${esc(num(f.remaining) == null ? 'Unknown' : count(f.remaining))}</td><td data-label="Resets"><span><b>${esc(resets)}</b>${note ? ` <small class="exc-quiet">${esc(note)}</small>` : ''}</span></td></tr>`;
    }).join('');
    return `<section class="exc-sec"><h3>Free allowance <span class="exc-n">${list.length}</span></h3>
<p class="exc-note">Free use in the current period, in tokens. An allowance that resets “Never” is one-time.</p>
<div class="ovk-table-wrap ovk-table--stack" role="region" aria-label="Free allowance" tabindex="0"><table class="ovk-table"><thead><tr><th scope="col">Who</th><th scope="col">Provider</th><th scope="col">What</th><th scope="col" class="is-num">Used</th><th scope="col" class="is-num">Allowance</th><th scope="col" class="is-num">Left</th><th scope="col">Resets</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

module.exports = { runReadings, readingsSection, allowanceSection, deliveryOf, DELIVERY };
