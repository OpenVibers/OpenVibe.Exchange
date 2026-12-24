'use strict';
/**
 * The Abuse page's review queue (plan 207). OpenVibe.AI opens one case per distinct throttle or rate-limit signal
 * (`abuse_review_cases`, AI #961) and records an operator's disposition of it; this draws the open cases with the
 * three dispositions and the reviewed ones with who, when and the note. A queue that could not be read says so: it
 * is never drawn as an empty queue. The cases carry an ASN, a tier and counts only, never an address, device or prompt.
 */
const kit = require('openvibe-shared/kit');

const { esc } = kit;

const DISPOSITIONS = Object.freeze([
    ['acknowledged', 'Acknowledge', 'It is real; the throttle is enough.'],
    ['dismissed', 'Dismiss', 'Not abuse, for example a busy school network.'],
    ['escalated', 'Escalate', 'It needs more than a throttle.'],
]);
const STATUS_WORDS = { open: 'open', acknowledged: 'acknowledged', dismissed: 'dismissed', escalated: 'escalated' };
const TONE = { acknowledged: 'ok', dismissed: '', escalated: 'bad', open: 'warn' };

function signal(c) {
    if (c.reason === 'velocity' && c.kind === 'asn') return 'Token spike from one network';
    if (c.reason === 'velocity' && c.kind === 'device') return 'Token spike from one device';
    if (c.reason === 'velocity' && c.kind === 'input') return 'The same request again and again';
    if (c.reason === 'hosting') return 'Too many requests from a data centre';
    if (c.reason === 'network') return 'Too many requests from one network';
    return [c.reason, c.kind].filter(Boolean).join(' · ') || 'A throttle signal';
}

const when = (iso) => {
    const t = Date.parse(iso || '');
    return Number.isFinite(t) ? `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC` : '—';
};

function facts(c) {
    const out = [];
    if (c.asn != null) out.push(`ASN ${c.asn}`);
    if (c.hosting) out.push('data centre');
    if (c.tier) out.push(`${c.tier} tier`);
    if (c.shared) out.push(`a shared device${c.accounts != null ? ` (${c.accounts} accounts)` : ''}`);
    const n = Number(c.events) || 0;
    out.push(`${n.toLocaleString('en-US')} ${n === 1 ? 'event' : 'events'}`);
    out.push(`first ${when(c.first_at)}`, `last ${when(c.last_at)}`);
    return out.join(' · ');
}

/** Who reviewed it, in words: the console's own service, the person looking, or another operator. */
function reviewer(by, viewerSubject) {
    if (!by) return 'someone';
    if (viewerSubject && by === viewerSubject) return 'you';
    if (by === 'svc:exchange') return 'the Exchange console';
    return 'another operator';
}

function openCase(c) {
    const id = encodeURIComponent(String(c.id));
    const buttons = DISPOSITIONS.map(([value, label]) => kit.button({ label, kind: value === 'escalated' ? 'danger' : 'quiet', name: 'status', value })).join('');
    return `<li class="ex-abuse-case" id="case-${esc(c.id)}">
<form class="ovk-form" method="post" action="/console/abuse/review/${id}">
<div class="ex-abuse-case-head"><h3>${esc(signal(c))}</h3>${kit.badge('open', 'warn')}</div>
<p class="ovk-muted ex-abuse-case-facts">${esc(facts(c))}</p>
<label>A note (optional)<textarea name="note" rows="2" maxlength="2000"></textarea></label>
<div class="ex-abuse-case-actions">${buttons}</div>
</form></li>`;
}

function reviewedCase(c, viewerSubject) {
    return `<li class="ex-abuse-case ex-abuse-case--done" id="case-${esc(c.id)}">
<div class="ex-abuse-case-head"><h3>${esc(signal(c))}</h3>${kit.badge(STATUS_WORDS[c.status] || String(c.status || ''), TONE[c.status] || '')}</div>
<p class="ovk-muted ex-abuse-case-facts">${esc(facts(c))}</p>
<p class="ex-abuse-case-by">${esc(`${STATUS_WORDS[c.status] ? STATUS_WORDS[c.status][0].toUpperCase() + STATUS_WORDS[c.status].slice(1) : 'Reviewed'} by ${reviewer(c.reviewed_by, viewerSubject)}, ${when(c.reviewed_at)}`)}${c.note ? `: ${esc(c.note)}` : ''}</p>
</li>`;
}

/** review: AI's `abuse-review` read, or null when it failed. notice: { kind, text } after a disposition. */
function reviewQueue(review, { viewerSubject = null, notice = null } = {}) {
    const head = '<h2 id="review-h">Review queue</h2>';
    const note = notice ? kit.notice(notice) : '';
    if (!review || !Array.isArray(review.cases)) {
        return `<section class="ex-abuse-review" id="review" aria-labelledby="review-h">${head}${note}${kit.notice({ kind: 'warn', text: 'The review queue could not be read from OpenVibe.AI. Throttling still works. Try again in a minute.' })}</section>`;
    }
    const counts = review.counts || {};
    const open = review.cases.filter((c) => c.status === 'open');
    const done = review.cases.filter((c) => c.status !== 'open');
    const tally = ['open', 'acknowledged', 'dismissed', 'escalated'].map((s) => `${Number(counts[s]) || 0} ${s}`).join(' · ');
    const help = DISPOSITIONS.map(([, label, text]) => `<li><strong>${esc(label)}</strong>: ${esc(text)}</li>`).join('');
    return `<section class="ex-abuse-review" id="review" aria-labelledby="review-h">${head}${note}
<p class="ovk-muted">${esc(tally)}. Each case is one signal; repeats while it is open add to its events. A later signal after a review opens a new case.</p>
<ul class="ex-abuse-help">${help}</ul>
${open.length ? `<ul class="ex-abuse-cases">${open.map(openCase).join('')}</ul>` : '<p class="ovk-empty-line">No open cases.</p>'}
${done.length ? `<h3 class="ex-abuse-done-h">Reviewed</h3><ul class="ex-abuse-cases">${done.map((c) => reviewedCase(c, viewerSubject)).join('')}</ul>` : ''}
</section>`;
}

const STATUSES = DISPOSITIONS.map(([value]) => value);

module.exports = { reviewQueue, signal, STATUSES };
