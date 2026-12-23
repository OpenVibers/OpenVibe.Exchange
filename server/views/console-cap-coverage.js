'use strict';
/**
 * What each spend cap really holds (plan item 36, "Set and verify provider spending limits"), on the owner console's
 * Providers page. The data is OpenVibe.AI's read-only GET /api/v1/admin/console/cap-coverage: paid providers grouped by
 * the key they spend on, the Setup caps per step and the routes each one counts, and every gap in plain words.
 *
 * Read only: nothing here sets, raises or lowers a cap. A cap is never shown as covering more than AI says it does: a
 * read that failed, or a part AI could not read, is said, never shown as an empty, healthy answer. Only key names
 * (vault:…, env:…) reach the page, never a key's value.
 */
const { esc } = require('../render/html');

// Each gap kind AI reports, in the owner's words (OpenVibe.AI server/budget/cap-coverage.js).
const GAP_WORDS = Object.freeze({
    shared_key: ['Same key, one cap', 'bad'],
    no_cap: ['No cap', 'bad'],
    same_company: ['Same company, not verified', 'warn'],
    cost_unknown: ['Cost unknown', 'warn'],
    cap_holds_nothing: ['Cap holds nothing', 'bad'],
    separate_counts: ['Counted apart', 'warn'],
    spend_not_counted: ['Spend not counted', 'bad'],
    route_outside_cap: ['Outside the cap', 'warn'],
    former_alias_counted: ['Old alias counted', 'warn'],
    lookup_failed: ['Not read', 'warn'],
});
const STATE_WORDS = Object.freeze({ capped: ['Capped', 'ok'], partly_capped: ['Partly capped', 'bad'], uncapped: ['No cap', 'bad'] });
const tag = ([text, tone]) => `<span class="exc-tag${tone ? ` is-${tone}` : ''}">${esc(text)}</span>`;
const usd = (n) => (n == null || n === '' || !Number.isFinite(Number(n)) ? null : `$${Number(n).toFixed(2)}`);
const arr = (v) => (Array.isArray(v) ? v : []);

function capText(r) {
    const cap = r.cap;
    if (!cap) return 'no cap';
    const spent = r.spent || null;
    const parts = [];
    if (cap.monthly_usd != null) parts.push(spent ? `${usd(spent.month_usd)} of ${usd(cap.monthly_usd)} this month` : `${usd(cap.monthly_usd)} a month`);
    if (cap.daily_usd != null) parts.push(spent ? `${usd(spent.today_usd)} of ${usd(cap.daily_usd)} today` : `${usd(cap.daily_usd)} a day`);
    if (r.over === true) parts.push('over its cap');
    if (r.over == null && cap && !spent) parts.push('spend not read');
    return parts.join(' · ');
}

function keyCard(k) {
    const providers = arr(k.providers);
    return `<li class="exc-cov-card">
  <p class="exc-cov-row"><b>${esc(k.key_ref)}</b>${tag(STATE_WORDS[k.state] || [String(k.state || 'Unknown'), ''])}</p>
  <ul class="exc-cov-items">${providers.map((r) => `<li><span>${esc(r.display_name || r.provider)}</span><small>${esc(capText(r))}</small></li>`).join('')}</ul>
  ${k.key_verified === false ? '<p class="exc-note">Which key each provider sends was not read, so this grouping is not verified.</p>' : ''}
</li>`;
}

function routeCapCard(c) {
    const counts = arr(c.counts);
    const amount = usd(c.monthly_usd);
    return `<li class="exc-cov-card">
  <p class="exc-cov-row"><b>${esc(c.task_kind)}</b><span class="exc-quiet">${esc(amount || '–')} a month</span></p>
  ${counts.length ? `<ul class="exc-cov-items">${counts.map((b) => `<li><span>${esc(b.route)}</span><small>${b.spent_usd == null ? 'spend not read' : `${esc(usd(b.spent_usd))} of ${esc(amount || '–')}${b.reached ? ' · reached' : ''}`}</small></li>`).join('')}</ul>` : '<p class="exc-note">No route runs under this cap today.</p>'}
  ${arr(c.not_held).length ? `<p class="exc-note">Not held: ${esc(arr(c.not_held).map((n) => `${n.route} (${n.why})`).join('; '))}</p>` : ''}
</li>`;
}

/** The section. @param cov AI's cap-coverage answer, or null when the read failed. */
function capCoverageSection(cov) {
    const head = '<h3>What each cap holds</h3>';
    if (!cov || typeof cov !== 'object') {
        return `<section class="exc-sec exc-cov" id="cap-coverage">${head}
<p class="exc-cov-warn">OpenVibe.AI did not say what each cap holds. Until it does, treat every cap as covering only its own provider or step.</p></section>`;
    }
    const s = cov.summary || {};
    const gaps = arr(cov.gaps);
    const keys = arr(cov.keys);
    const routeCaps = arr(cov.route_caps);
    const stats = [[s.paid_providers, 'paid providers'], [s.capped_providers, 'with a cap'], [s.route_caps, 'step caps'], [gaps.length, gaps.length === 1 ? 'gap' : 'gaps']]
        .filter(([n]) => n != null);
    const partial = cov.complete === false
        ? `<p class="exc-cov-warn">Part of this was not read (${esc(arr(cov.unavailable).join(', ') || 'unknown')}). Do not read it as full coverage.</p>` : '';
    const gapList = gaps.length
        ? `<ul class="exc-cov-gaps">${gaps.map((g) => `<li>${tag(GAP_WORDS[g.kind] || [String(g.kind || 'Gap'), 'warn'])}<span>${esc(g.text || '')}</span></li>`).join('')}</ul>`
        : cov.complete === false ? '' : '<p class="exc-note">No gap found: every paid provider and step that spends is under its own cap.</p>';
    const details = keys.length || routeCaps.length ? `<details class="exc-fold exc-cov-more"><summary>By key and by step</summary><div class="exc-fold-body">
  ${keys.length ? `<h4>Paid providers, by the key they spend on</h4><ul class="exc-cov-list">${keys.map(keyCard).join('')}</ul>` : ''}
  ${routeCaps.length ? `<h4>Setup caps per step</h4><ul class="exc-cov-list">${routeCaps.map(routeCapCard).join('')}</ul>` : ''}
</div></details>` : '';
    return `<section class="exc-sec exc-cov" id="cap-coverage">${head}
<p class="exc-note">A cap stops only its own provider or step. Keys at one company may bill one project, which OpenVibe.AI cannot see: set a budget there too.</p>
${stats.length ? `<dl class="exc-stats">${stats.map(([n, l]) => `<div><dt>${esc(l)}</dt><dd>${esc(n)}</dd></div>`).join('')}</dl>` : ''}
${partial}${gapList}${details}</section>`;
}

module.exports = { capCoverageSection, GAP_WORDS };
