'use strict';
/**
 * The page that is not here is the shared kit.gone (OpenVibe_Open_Plan 10.00, one design for the error pages; the
 * owner, 12-13, of Community's "Paste not found": "the button styles are lame, need icons, and the overall layout and
 * design for these kinda pages needs overhaul"). The mark in a lit ring, the status chip, the words under the title,
 * the site's own doors as the kit's buttons (every one of them a route this site serves), a search of the models and a
 * quiet report link.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');

(async () => {
    const t = await boot();
    try {
        await check('a page that is not here is the shared lost page', async () => {
            const r = await t.get('/ov-not-a-page');
            assert.strictEqual(r.status, 404);
            assert.match(r.text, /<section class="ovk-gone[^"]*" aria-labelledby="ovk-gone-h">/, 'the shared lost page');
            assert.match(r.text, /<p class="ovk-gone-code"><b>404<\/b><span>Not found<\/span><\/p>/, 'the status chip');
            assert.match(r.text, /<h1 id="ovk-gone-h" class="ovk-gone-title">Not found<\/h1>/, 'its title');
            assert.match(r.text, /<p class="ovk-gone-text">Nothing lives at \/ov-not-a-page\.<\/p>/, 'the words under it');
            // The site's own doors: every way on is a route this site serves.
            for (const href of ['/', '/models', '/rankings'])
                assert.match(r.text, new RegExp(`class="ovk-btn[^"]*"[^>]*href="${href}"`), `a way on to ${href}`);
            assert.match(r.text, /<a[^>]+href="\/"[^>]*>[\s\S]*?Every model/, 'the door to every model');
            const ways = r.text.slice(r.text.indexOf('ovk-gone-ways'), r.text.indexOf('</p>', r.text.indexOf('ovk-gone-ways')));
            assert.strictEqual((ways.match(/<svg class="ovk-i/g) || []).length, 3, 'every way on carries its icon');
            // The site's own search: the model search the home page carries.
            assert.match(r.text, /<form class="ovk-gone-find" role="search" action="\/models" method="get">/, 'a search of the models');
            assert.match(r.text, /<input type="search" name="q" placeholder="Find a model or a provider"/, 'the search box');
            assert.match(r.text, /<p class="ovk-gone-foot"><a href="https:\/\/openvibe\.help\/tickets\/new\?site=openvibe\.exchange">/, 'a report link');
            assert.match(r.text, /<link rel="stylesheet" href="[^"]*kit[^"]*\.css/, 'the kit\'s stylesheet is on the page');
            assert.doesNotMatch(r.text, /<div class="ovk-empty">/, 'not the old bare empty card');
        });
    } finally {
        await t.close();
    }
    done();
})();
