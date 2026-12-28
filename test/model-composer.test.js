'use strict';
const assert = require('node:assert/strict');
const { createFakeAi } = require('./helpers/ai');
const platform = require('../server/views/platform');

(async () => {
    const catalog = await createFakeAi().catalog();
    const home = platform.home({ catalog, usage: {}, viewer: { kind: 'anonymous' } });
    assert.match(home, /<form[^>]+data-ovt-composer/);
    assert.match(home, /action="\/models"/);
    assert.match(home, /name="q"/);
    // A model search takes words, typed or spoken: no + (camera, photos, files) and no file chips (11-14 review).
    assert.match(home, /<form[^>]+data-ovc-no-more[^>]*>/, 'no + on the model search');
    assert.match(home, /<form[^>]+data-ovc-no-files[^>]*>/, 'and no files');
    const list = platform.modelsPage({ catalog, query: { q: 'Gemini', provider: 'google', capability: 'vision' } });
    assert.equal((list.match(/name="q"/g) || []).length, 1, 'one main search box');
    assert.match(list, /<form method="get" action="\/models" class="ov-find-native"/);
    assert.match(list, /name="provider" multiple/); assert.match(list, /value="google" selected/);
    assert.match(list, /name="capability" multiple/); assert.match(list, /value="vision" selected/);
    assert.match(list, /name="q" value="Gemini"/);
    assert.match(list, /<button type="submit">Search<\/button>/);
    assert.doesNotMatch(list, /ovt-composer|data-ov-trending-items/, 'one shared Find form, with no network trending composer');
    process.stdout.write('model composer passed\n');
})().catch((err) => { process.stderr.write(String(err.stack || err)); process.exitCode = 1; });
