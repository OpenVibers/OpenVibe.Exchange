'use strict';
/**
 * The owner's plan credits page (12-13, the owner: "we do have the free API credits that are included with our Codex and
 * Claude plans … keep track of how many of those we've used each month, and also how much are free, and also preference
 * those when we can … make the most use of those"). Read from OpenVibe.AI's console section `credits`: for each provider
 * whose account gets a monthly API credit with a plan, what it spent this cycle and today against today's pace (the credit
 * left spread to the next grant, which the router follows when it puts that provider first), and a form to change it; and
 * a form to add one. Kit controls only.
 */
const kit = require('openvibe-shared/kit');

const { esc } = kit;
const money = (n) => (n == null || !Number.isFinite(Number(n)) ? '—' : `$${Number(n).toFixed(Number(n) !== 0 && Math.abs(Number(n)) < 1 ? 2 : 2)}`);
const date = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '—');

function creditCard(c) {
    const used = c.monthly_usd ? Math.min(100, Math.round(100 * (c.spent_usd || 0) / c.monthly_usd)) : 0;
    const on = c.status !== 'disabled' && c.cycle_start;
    const state = !on ? kit.badge('off') : c.left_usd <= 0 ? kit.badge('used up', 'bad') : c.within_pace ? kit.badge('preferred now', 'ok') : kit.badge('past today\'s pace', 'warn');
    return `<form class="ovk-form ex-img-task ex-credit" method="post" action="/console/credits">
      <input type="hidden" name="provider_key" value="${esc(c.provider)}">
      <header class="ex-img-task-head">
        <div><h3>${esc(c.label || c.provider)}</h3><p>${esc(c.provider)}${c.source_url ? ` · <a href="${esc(c.source_url)}" rel="noopener" target="_blank">terms</a>` : ''}</p></div>
        <div class="ex-img-task-spend"><strong>${money(c.left_usd)}</strong><span>left of ${money(c.monthly_usd)}</span></div>
      </header>
      <div class="ex-img-meter" role="meter" aria-label="${esc(c.label || c.provider)} used this cycle" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${used}"><span style="width:${used}%"></span></div>
      ${on ? kit.stats([[money(c.spent_usd), 'Used this cycle'], [`${money(c.spent_today_usd)} of ${money(c.pace_today_usd)}`, 'Today, of today\'s pace'], [date(c.next_grant), 'Next grant']], { label: 'This credit' }) : ''}
      <p class="ovk-muted ex-credit-state">${state} ${on ? `While today is under its pace, the router tries ${esc(c.provider)} first; what the credit pays is not counted toward your day limit.` : ''}</p>
      <div class="ex-img-task-fields">
        <label class="ex-img-money"><span>A month</span><span class="ex-img-dollar">$</span><input name="monthly_usd" type="number" inputmode="decimal" min="0" max="100000" step="1" value="${esc(c.monthly_usd ?? '')}" required></label>
        <label class="ex-img-money ex-credit-day"><span>Arrives on day</span><input name="resets_day" type="number" inputmode="numeric" min="1" max="31" step="1" value="${esc(c.resets_day ?? 1)}" required></label>
        <label class="ex-credit-text"><span>What it is</span><input name="label" type="text" maxlength="200" value="${esc(c.label || '')}" placeholder="Claude Max 20x monthly API credits"></label>
        <label class="ex-credit-text"><span>Where it says so</span><input name="source_url" type="url" maxlength="500" value="${esc(c.source_url || '')}" placeholder="https://…"></label>
      </div>
      <footer class="ex-img-task-foot"><label class="ex-credit-on"><input type="checkbox" role="switch" class="ovk-switch" name="on" value="1"${c.status === 'disabled' ? '' : ' checked'}><span>In use</span></label>${kit.button({ label: 'Save', small: true })}</footer>
    </form>`;
}

function addForm(providers, taken) {
    const free = providers.filter((p) => !taken.has(p.key));
    if (!free.length) return '';
    return `<form class="ovk-form ex-img-task ex-credit ex-credit-add" method="post" action="/console/credits">
      <header class="ex-img-task-head"><div><h3>Add a plan credit</h3><p>A monthly API credit an account gets with a plan: Claude Max ($100 or $200 to the linked Console organization) or ChatGPT Pro ($100 or $200 to the linked API organization). Only keys from that organization spend it.</p></div></header>
      <fieldset class="ex-img-sizes"><legend>Provider</legend>${kit.chips({ name: 'provider_key', single: true, options: free.map((p) => [p.key, p.display_name || p.key, false]) })}</fieldset>
      <div class="ex-img-task-fields">
        <label class="ex-img-money"><span>A month</span><span class="ex-img-dollar">$</span><input name="monthly_usd" type="number" inputmode="decimal" min="0" max="100000" step="1" required placeholder="200"></label>
        <label class="ex-img-money ex-credit-day"><span>Arrives on day</span><input name="resets_day" type="number" inputmode="numeric" min="1" max="31" step="1" value="1" required></label>
        <label class="ex-credit-text"><span>What it is</span><input name="label" type="text" maxlength="200" placeholder="Claude Max 20x monthly API credits"></label>
        <label class="ex-credit-text"><span>Where it says so</span><input name="source_url" type="url" maxlength="500" placeholder="https://…"></label>
      </div>
      <input type="hidden" name="on" value="1">
      <footer class="ex-img-task-foot"><span></span>${kit.button({ label: 'Add the credit', small: true })}</footer>
    </form>`;
}

function creditsPage({ data = {}, error = null, saved = null } = {}) {
    const credits = data.credits || [];
    const providers = data.providers || [];
    const total = credits.filter((c) => c.status !== 'disabled').reduce((n, c) => n + (Number(c.monthly_usd) || 0), 0);
    const left = credits.reduce((n, c) => n + (Number(c.left_usd) || 0), 0);
    return `<div class="ex-wrap ex-img ex-credits">
      ${kit.head({ title: 'Plan credits', sub: 'The API credit your plans include each month: what is used, what is left, and how fast the router spends it.', icon: 'wallet' })}
      ${error ? kit.notice({ kind: 'error', text: error }) : ''}${saved ? kit.notice({ kind: 'ok', text: saved }) : ''}
      ${credits.length ? kit.stats([[money(left), 'Left this month'], [money(total), 'A month in all'], [String(credits.length), credits.length === 1 ? 'Credit' : 'Credits']], { label: 'Plan credits' }) : ''}
      ${kit.section({ id: 'credits', title: 'Credits', icon: 'wallet',
        note: 'Spent evenly: each day the router prefers a provider with credit until that day\'s share (what is left over the days to the next grant) is used, so nothing is lost at the reset and nothing runs out early.',
        body: `<div class="ex-img-tasks">${credits.map(creditCard).join('')}${addForm(providers, new Set(credits.map((c) => c.provider)))}</div>` })}
    </div>`;
}

module.exports = { creditsPage };
