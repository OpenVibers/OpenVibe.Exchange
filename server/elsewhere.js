'use strict';
/**
 * What else OpenVibe has on a page's subject, printed by the server so the links are in the HTML a crawler reads
 * (openvibe-shared/related: the same cards ov-related.js draws after the page loads). It never waits long and never
 * throws; ctx.relatedFetch is a test's stand-in for the network.
 *
 * openvibe-shared/related is newer than some Shared releases this service may be pinned to. A Shared that does not
 * export it is the same as a lookup that failed: no section, and the page and the app are untouched. Loading it must
 * never stop the app from starting; it is loaded here once, and the links appear when the pin carries the module.
 */
const ovServe = require('openvibe-shared/serve');

const SITE = 'openvibe.exchange';
const ABSENT = new Set(['ERR_PACKAGE_PATH_NOT_EXPORTED', 'MODULE_NOT_FOUND']);

/** openvibe-shared/related, or null when the pinned Shared has no such module. Any other failure is a real bug and is thrown. */
function loadRelated(load = require) {
    try { return load('openvibe-shared/related'); } catch (e) {
        if (e && ABSENT.has(e.code)) return null;
        throw e;
    }
}

const related = loadRelated();

async function elsewhereFor(ctx, q, here, mod = related) {
    if (!q || !mod) return '';
    const items = await mod.search(q, { site: SITE, here, limit: 6, ...(ctx && ctx.relatedFetch ? { fetch: ctx.relatedFetch } : {}) });
    return mod.render({ items, q, site: SITE, css: ovServe.url('ov-related.css') });
}

module.exports = { elsewhereFor, loadRelated, available: Boolean(related) };
