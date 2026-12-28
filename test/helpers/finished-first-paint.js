'use strict';
// Use the actual public layout and the actual alternate-site labels, without starting Exchange.
const path = require('node:path');
const { renderPage, NAV } = require('../../server/render/layout');
const { html } = require('../../server/render/html');
const { SITE } = require('../../server/http/compare-site');
const SHARED = path.dirname(require.resolve('openvibe-shared/package.json'));
const EXCHANGE_LINKS = ['/', ...NAV.map(l => l.href)];
const COMPARE_LINKS = SITE.nav.map(l => l.href);
// A viewer as server/http/principal.js hands it to renderPage: a member gets Dashboard, the owner the AI console too.
const VIEWERS = { member: { kind: 'user', username: 'member' }, owner: { kind: 'user', username: 'owner', role: 'owner' } };
function publicPage(pathNow, alternate = false, viewer) {
    return renderPage({
        path: pathNow, ...(viewer ? { viewer: VIEWERS[viewer] } : {}), title: 'Public fixture', config: { baseUrl: 'https://openvibe.exchange' },
        ...(alternate ? { site: { ...SITE, baseUrl: 'https://openvibe.compare' } } : {}),
        index: false, body: html`<p id="fixture-main"><i data-ov-icon="chip"></i> Public fixture</p>`,
    });
}
module.exports = { SHARED, EXCHANGE_LINKS, COMPARE_LINKS, VIEWERS, publicPage };
