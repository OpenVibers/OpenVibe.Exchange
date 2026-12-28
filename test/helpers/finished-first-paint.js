'use strict';
// Use the actual public layout and the actual alternate-site labels, without starting Exchange.
const path = require('node:path');
const { renderPage, NAV } = require('../../server/render/layout');
const { html } = require('../../server/render/html');
const { SITE } = require('../../server/http/compare-site');
const SHARED = path.dirname(require.resolve('openvibe-shared/package.json'));
const EXCHANGE_LINKS = ['/', ...NAV.map(l => l.href)];
const COMPARE_LINKS = SITE.nav.map(l => l.href);
function publicPage(pathNow, alternate = false) {
    return renderPage({
        path: pathNow, title: 'Public fixture', config: { baseUrl: 'https://openvibe.exchange' },
        ...(alternate ? { site: { ...SITE, baseUrl: 'https://openvibe.compare' } } : {}),
        index: false, body: html`<p id="fixture-main"><i data-ov-icon="chip"></i> Public fixture</p>`,
    });
}
module.exports = { SHARED, EXCHANGE_LINKS, COMPARE_LINKS, publicPage };
