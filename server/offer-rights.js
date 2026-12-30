'use strict';
/**
 * May OpenVibe sell this offer? Read from the offer's own `access` (AI's provider_access, migrations/0024 there),
 * never from its `trust`: AI marks every offer that is not a person's machine `trust: 'first-party'`, a hosted API
 * with no resale agreement included (plan 398: "distinguish first-party availability and actual resale policy").
 *
 * AI's router resells only OWN_DEPLOYMENT and AUTHORIZED_WHOLESALE capacity (OpenVibe.AI
 * server/providers/model-catalog.js, MANAGED_ACCESS). Anything else, a missing access included (an older AI, a
 * kept copy, a typo), is not for sale here: it is listed with its price as the provider's own, never as OpenVibe's
 * price, never as the cheapest, and without Try it. A person's own machine shared on the network (community) is
 * the one other kind Exchange sells: compute people own (/sell).
 */
const RIGHTS = {
    community: { sellable: true, tier: 'community', label: 'Community', note: 'A person’s own machine, shared by its owner.' },
    own: { sellable: true, tier: 'first-party', label: 'OpenVibe', note: 'Capacity OpenVibe runs itself.' },
    agreed: { sellable: true, tier: 'authorized', label: 'Resale agreed', note: 'An agreement on file lets OpenVibe sell it.' },
    unverified: { sellable: false, tier: 'third-party', label: 'Not sold here', note: 'No resale agreement on file: OpenVibe does not sell it. Its price is the provider’s own.' },
};

/** The offer's resale standing: { key, sellable, tier, label, note }. Unknown is not verified, never allowed. */
function rightsOf(offer) {
    const o = offer && typeof offer === 'object' ? offer : {};
    const key = o.trust === 'community' ? 'community'
        : o.access === 'OWN_DEPLOYMENT' ? 'own'
            : o.access === 'AUTHORIZED_WHOLESALE' ? 'agreed'
                : 'unverified';
    return { key, ...RIGHTS[key] };
}

const sellable = (offer) => rightsOf(offer).sellable;

/** The offer a call pins by its exact id: one OpenVibe may sell first, else the first with an id (AI then refuses it). */
const pinOf = (offers) => {
    const list = Array.isArray(offers) ? offers : [];
    return list.find((o) => o && o.id && sellable(o)) || list.find((o) => o && o.id) || list[0] || null;
};

module.exports = { rightsOf, sellable, pinOf };
