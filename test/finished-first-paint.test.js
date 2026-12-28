'use strict';
// A response must already contain the finished shared bar and its icons before any script runs.
const assert = require('node:assert/strict');
const { boot, check, done } = require('./helpers/boot');

(async () => {
    const t = await boot();
    const member = t.network.addUser('first-paint-member');
    await check('served pages have a finished bar and drawn icons before JavaScript', async () => {
        for (const [path, as] of [['/', null], ['/models', null], ['/', member], ['/models', member]]) {
            const r = await t.get(path, as ? { as } : undefined);
            assert.equal(r.status, 200, path);
            const nav = /<nav class="openvibe-navbar[^\"]*"[^>]*data-ov-hydrate="[^"]+"[^>]*>([\s\S]*?)<\/nav>/.exec(r.text);
            assert.ok(nav, `${path}: server bar can hydrate`);
            assert.match(nav[1], /class="ov-mark[^\"]*"[^>]*><svg/, `${path}: mark is inline`);
            assert.match(nav[1], /id="openvibe-burger"[^>]*>[\s\S]*?<svg/, `${path}: menu icon is inline`);
            assert.match(nav[1], /class="openvibe-navbar-links"[\s\S]*?<svg/, `${path}: link icons are inline`);
            assert.doesNotMatch(r.text, /<i\b(?=[^>]*data-ov-(?:icon|brand)=)[^>]*>\s*<\/i>/, `${path}: no empty page icon`);
            // The printed bar is the viewer's own: a member's carries Dashboard and the page is never cached publicly.
            const who = `${path} ${as ? 'member' : 'visitor'}`;
            const dashboard = /<a href="\/dashboard" class="ovnav-link[^"]*">[\s\S]*?<svg[\s\S]*?Dashboard<\/span><\/a>/;
            if (as) assert.match(nav[1], dashboard, `${who}: Dashboard is in the printed bar, icon drawn`);
            else assert.doesNotMatch(nav[1], /href="\/dashboard"/, `${who}: no Dashboard in a visitor's bar`);
            assert.match(r.headers.get('cache-control') || '', as ? /private.*no-store|no-store.*private/ : /public/, `${who}: cache`);
        }
    });
    await t.close();
    done();
})().catch(error => { console.error(error); process.exitCode = 1; });
