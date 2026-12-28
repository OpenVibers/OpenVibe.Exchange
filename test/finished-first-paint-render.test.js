'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseHTML } = require('linkedom');
const { EXCHANGE_LINKS, COMPARE_LINKS, publicPage } = require('./helpers/finished-first-paint');
for (const [url, active, alternate = false] of [
    ['/', null], ['/models', '/models'], ['/models?sort=x', '/models'], ['/models/fixture', '/models'],
    ['/rankings', '/rankings'], ['/compare', '/compare', true],
]) {
    test(url + ' is a finished public layout using the locked Shared release', () => {
        const { document: d } = parseHTML(publicPage(url, alternate));
        assert.equal(d.querySelectorAll('#navbar-mount').length, 1);
        const mount = d.querySelector('#navbar-mount'), nav = mount.querySelector('nav[data-ov-hydrate]');
        assert.ok(nav?.getAttribute('data-ov-hydrate'), 'server bar can hydrate');
        assert.equal(mount.querySelectorAll('nav[data-ov-hydrate]').length, 1);
        assert.ok(nav.querySelector('.ov-mark svg'), 'brand drawn');
        assert.ok(nav.querySelector('#openvibe-burger svg'), 'menu drawn');
        assert.ok(nav.querySelector('.openvibe-navbar-links svg'), 'link icons drawn');
        assert.ok(nav.querySelector('#openvibe-login-btn svg'), 'account slot drawn');
        assert.equal(nav.querySelector('.openvibe-navbar-brand .name').textContent, alternate ? 'OpenVibe.Compare' : 'OpenVibe.Exchange');
        assert.deepEqual([...new Set([...nav.querySelectorAll('a.active')].map(a => a.getAttribute('href')))], active ? [active] : []);
        assert.ok(d.querySelector('#fixture-main [data-ov-icon="chip"] svg'), 'actual page icon drawn');
        assert.equal(d.querySelector('#fixture-main').textContent.trim(), 'Public fixture');
        const fallback = [...mount.querySelectorAll('noscript nav a')].map(a => a.getAttribute('href'));
        const navLinks = [...nav.querySelectorAll('a')].map(a => a.getAttribute('href'));
        for (const href of alternate ? COMPARE_LINKS : EXCHANGE_LINKS) {
            assert.equal(fallback.filter(x => x === href).length, alternate && href === '/' ? 2 : 1, 'no-JS link ' + href);
            if (href !== '/') assert.ok(navLinks.includes(href), 'normal menu preserves ' + href);
        }
        assert.equal(d.querySelectorAll('style[data-ov-first-nav]').length, 1);
    });
}

test('public body, canonical and ordinary destinations survive either shell', () => {
    for (const [url, alternate] of [['/models', false], ['/compare', true]]) {
        const { document: d } = parseHTML(publicPage(url, alternate));
        assert.equal(d.querySelector('#fixture-main').textContent.trim(), 'Public fixture');
        assert.equal(d.querySelector('link[rel=canonical]').getAttribute('href'), (alternate ? 'https://openvibe.compare' : 'https://openvibe.exchange') + url);
        const hrefs = [...d.querySelectorAll('#navbar-mount a')].map(a => a.getAttribute('href'));
        for (const href of alternate ? COMPARE_LINKS : EXCHANGE_LINKS) if (href !== '/') assert.ok(hrefs.includes(href), 'retained ordinary link ' + href);
    }
});
