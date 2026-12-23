'use strict';
/**
 * What AI can make: the live creation catalogue from OpenVibe.AI's GET /api/v1/creations (ai.creation-list@1),
 * shown with each entry's kind, what it needs first, where the result lands and its proof. An entry without a
 * verified check is marked "Not proven yet", never shown as verified or supported.
 */
const kit = require('openvibe-shared/kit');
const { esc } = require('../render/html');

const PRODUCT_NAMES = {
    ai: 'OpenVibe.AI', blog: 'OpenVibe.Blog', codes: 'OpenVibe.Codes', community: 'OpenVibe.Community',
    design: 'OpenVibe.Design', food: 'OpenVibe.Food', games: 'OpenVibe.Games', live: 'OpenVibe.Live',
    media: 'OpenVibe.Media', meme: 'OpenVibe.Meme', news: 'OpenVibe.News', pics: 'OpenVibe.Pics',
    quest: 'OpenVibe.Quest', rent: 'OpenVibe.Rent', reviews: 'OpenVibe.Reviews', space: 'OpenVibe.Space',
    tools: 'OpenVibe.Tools', trade: 'OpenVibe.Trade', wiki: 'OpenVibe.Wiki',
};
const TYPE_NAMES = {
    post: 'Post', article: 'Article', outline: 'Outline', image: 'Image', icon: 'Icon', caption: 'Caption',
    alt_text: 'Alt text', summary: 'Summary', comparison: 'Comparison', analysis: 'Analysis',
    documentation: 'Documentation', app: 'App', recipe: 'Recipe', check: 'Check', text: 'Text',
};
const LANDS_AS = {
    draft: 'saved as your own draft to edit and publish',
    proposal: 'filed for a person in the product to review',
    saved: 'saved in the product as your own',
    shown: 'shown to you and not kept',
};

const productName = (id) => PRODUCT_NAMES[id] || (id ? `OpenVibe ${String(id).charAt(0).toUpperCase()}${String(id).slice(1)}` : 'OpenVibe');
const typeName = (id) => TYPE_NAMES[id] || (id ? String(id).replace(/_/g, ' ') : 'Not typed yet');
const https = (v) => (typeof v === 'string' && /^https:\/\//.test(v) ? v : null);

function needsOf(c) {
    const out = [];
    if (Array.isArray(c.prerequisites)) {
        for (const p of c.prerequisites) {
            if (p && typeof p.text === 'string' && p.text.trim()) out.push(p.text.trim());
        }
    }
    const a = c.access && typeof c.access === 'object' ? c.access : null;
    if (a) {
        if (a.floor_18) out.push('18+ confirmation');
        if (a.guest === false && a.signed_in) out.push('A signed-in OpenVibe account');
    }
    if (!out.length) out.push('No extra setup');
    return [...new Set(out)];
}

function destinationOf(c) {
    const d = c.destination;
    if (!d || typeof d !== 'object' || !d.product) return 'Not stated yet';
    const words = LANDS_AS[d.lands_as] || (d.lands_as ? String(d.lands_as).replace(/_/g, ' ') : 'kept by the product');
    return `${productName(d.product)} — ${words}${d.place ? ` (${d.place})` : ''}`;
}

function proofOf(c) {
    const ev = c.evidence && typeof c.evidence === 'object' ? c.evidence : null;
    if (ev && ev.status === 'verified' && typeof ev.check === 'string' && ev.check.trim().length > 0) {
        const when = typeof ev.checked_at === 'string' && ev.checked_at.trim() ? ` · checked ${esc(ev.checked_at.trim())}` : '';
        return `${kit.badge('Verified', 'ok')} <code>${esc(ev.check.trim())}</code>${when}`;
    }
    return `${kit.badge('Not proven yet', 'warn')} <span class="ex-muted">No check of its own yet.</span>`;
}

function creationCard(c) {
    const start = https(c.start_url);
    const name = esc(c.name || 'An AI creation');
    return `<article class="ex-card ex-creation" id="creation-${esc(c.id || '')}">
<div class="ex-sec-body">
<p class="ex-muted">${kit.badge(typeName(c.artifact_type), 'accent')} ${esc(productName(c.product))}${c.costs_coins ? ' · may use paid AI after the free allowance' : ' · free to use'}</p>
<h2>${start ? `<a href="${esc(start)}">${name}</a>` : name}</h2>
<p class="ex-prose"><strong>You give:</strong> ${esc(c.gives || '—')}</p>
<p class="ex-prose"><strong>You get:</strong> ${esc(c.returns || '—')}</p>
<p class="ex-prose"><strong>Type:</strong> ${esc(typeName(c.artifact_type))}</p>
<p class="ex-prose"><strong>What you need first:</strong> ${esc(needsOf(c).join('; '))}</p>
<p class="ex-prose"><strong>Where it lands:</strong> ${esc(destinationOf(c))}</p>
<p class="ex-prose"><strong>Proof:</strong> ${proofOf(c)}</p>
${start ? `<p class="ex-actions"><a class="ovk-btn ovk-btn--primary" href="${esc(start)}">Start here</a></p>` : ''}
</div>
</article>`;
}

function creationsPage(data = {}) {
    const list = Array.isArray(data.creations) ? data.creations.filter((c) => c && typeof c === 'object') : [];
    const notices = [
        data.unavailable ? kit.notice({ kind: 'warn', text: 'The creation catalogue is not available right now. Try again in a moment.' }) : '',
        !data.unavailable && data.stale ? kit.notice({ kind: 'info', text: 'This is the last creation catalogue read; OpenVibe.AI is not answering right now.' }) : '',
    ].join('');
    return `<div class="ex-wrap ex-page ex-creations">
${kit.head({
    title: 'What AI can make',
    sub: 'Everything OpenVibe.AI can make across the network: the kind of result, what you need first, where it lands, and whether it has been verified.',
    actions: [kit.button({ href: '/', label: 'All models', kind: 'quiet', icon: 'spark' })],
})}
${notices}
${!data.unavailable && !list.length ? kit.empty({ icon: 'spark', title: 'No creations listed yet', text: 'When OpenVibe.AI has a live creation, it shows here.' }) : ''}
${list.length ? `<p class="ex-muted">${list.length} creation${list.length === 1 ? '' : 's'}${data.generated_at ? ` · read ${esc(String(data.generated_at))}` : ''}</p><div class="ex-grid">${list.map(creationCard).join('')}</div>` : ''}
</div>`;
}

module.exports = { creationsPage, TYPE_NAMES, PRODUCT_NAMES };
