'use strict';
/**
 * Which OpenVibe services may spend your Vibes on AI (12-11, the owner: "you start it, your Vibes pay"; OpenVibe.AI #836,
 * /api/v1/me/spend). A service you say yes to may have AI charge your Vibes once your free allowance is spent, or when it
 * runs a paid model for you (a Codes task on Claude), never more than your cap on one task. Off by default, yours to change.
 */
const { esc } = require('../render/html');

/** The services that start AI runs for people, in the order people meet them. */
const SERVICES = [
    ['codes', 'OpenVibe.Codes', 'Coding tasks you start, and their reviews on paid models like Claude.'],
    ['actor', 'OpenVibe.Actor', 'Your agent\'s work for you.'],
    ['chat', 'OpenVibe.Chat', 'Vibe, your assistant in Chat.'],
    ['space', 'OpenVibe.Space', 'Spaces you build with AI.'],
    ['design', 'OpenVibe.Design', 'Pictures and designs you make.'],
    ['live', 'OpenVibe.Live', 'AI in your streams: titles, captions, clips.'],
    // 12-13 (Blog plan B4): drafts from what you fed your blog, on the model you chose there.
    ['blog', 'OpenVibe.Blog', 'Drafts of your posts and their pictures, on the models you chose.'],
];
const CAPS = [25, 50, 100, 250, 500, 1000];
// 12-13 (the owner turned Codes on at "$5 a day"): a daily limit beside the task's, every task of the day counted (AI's
// day_cap_vibes). 0 = none; a new yes starts at $5 a day.
const DAY_CAPS = [0, 100, 250, 500, 1000, 2500, 5000];
const DEFAULT_DAY_CAP = 500;

function spendingPage({ services = [], creditsOn = false, error = null, saved = null }) {
    const on = new Map(services.map((s) => [s.service, s]));
    const rows = SERVICES.map(([id, name, what]) => {
        const s = on.get(id);
        const cap = s ? s.task_cap_vibes : 100;
        const options = CAPS.concat(CAPS.includes(cap) ? [] : [cap]).sort((a, b) => a - b)
            .map((v) => `<option value="${v}"${v === cap ? ' selected' : ''}>${v.toLocaleString('en-US')} Vibes ($${(v / 100).toFixed(2)})</option>`).join('');
        const day = s ? (s.day_cap_vibes || 0) : DEFAULT_DAY_CAP;
        const dayOptions = DAY_CAPS.concat(DAY_CAPS.includes(day) ? [] : [day]).sort((a, b) => a - b)
            .map((v) => `<option value="${v}"${v === day ? ' selected' : ''}>${v ? `${v.toLocaleString('en-US')} Vibes ($${(v / 100).toFixed(2)})` : 'No daily limit'}</option>`).join('');
        return `<article class="ex-credential-card ex-spend-row" id="spend-${esc(id)}">
<div><strong>${esc(name)}</strong><span class="ex-credential-kind">${s ? 'May spend your Vibes' : 'Free allowance only'}</span></div>
<p class="ex-prose">${esc(what)}</p>
<form class="ovk-form ex-spend-form" method="post" action="/privacy/spending/${encodeURIComponent(id)}">
<label>At most, one task<select name="task_cap_vibes">${options}</select></label>
<label>At most, a day<select name="day_cap_vibes">${dayOptions}</select></label>
<button class="ovk-btn ${s ? 'ovk-btn--quiet' : 'ovk-btn--primary'}" type="submit">${s ? 'Save' : 'Let it spend my Vibes'}</button>
</form>
${s ? `<form method="post" action="/privacy/spending/${encodeURIComponent(id)}/off"><button class="ovk-btn ovk-btn--quiet" type="submit">Turn off</button></form>` : ''}
</article>`;
    }).join('');
    return `<div class="ex-wrap ex-page ex-credentials ex-spending">
<header class="ex-credentials-head"><p class="ex-eyebrow">Your account</p><h1>Services that may spend your Vibes</h1>
<p class="ex-prose">Every OpenVibe service has a free AI allowance for you. When it is spent, or when a service runs a paid model for you (a coding task on Claude, say), it stops, unless you let that service use your Vibes here. It never spends more than your limit on one task (a coding task, say, however many calls it makes) or in one day, every charge is on your wallet with the service and the model, and you can turn it off any time. 100 Vibes = $1 of credit.</p>
${creditsOn ? '' : '<p class="ex-prose ex-muted" role="note">Paying for AI with Vibes is not switched on yet. What you choose here is kept for when it is.</p>'}</header>
${error ? `<p class="ex-console-error" role="alert">${esc(error)}</p>` : ''}
${saved ? `<p class="ex-prose" role="status">${esc(saved)}</p>` : ''}
<section class="ex-credential-section"><div class="ex-credential-list">${rows}</div></section>
<p class="ex-prose"><a href="https://openvibe.network/wallet">Your wallet</a> · <a href="/privacy/keys">Your own provider keys</a> (a key of your own always comes first, at a 0% fee).</p>
</div>`;
}

module.exports = { spendingPage, SERVICES, CAPS, DAY_CAPS };
