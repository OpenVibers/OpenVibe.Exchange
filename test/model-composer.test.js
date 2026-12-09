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
    assert.match(list, /class="ovt-c-row"/);
    assert.match(list, /class="ovt-c-tools"/);
    assert.match(list, /name="provider" value="google"/);
    assert.match(list, /name="capability" value="vision"/);
    assert.match(list, /data-ovt-text>Gemini<\/textarea>/);
    assert.match(list, /<button[^>]+type="submit">Apply filters<\/button>/);
    assert.doesNotMatch(list, /data-ovt-text required/, 'filter-only search must be submittable');
    // UI note #67 (Codex 12-09): /models suggests its own models, never the network's trending searches.
    const items = /data-ov-trending-items="([^"]+)"/.exec(list);
    assert.ok(items, '/models gives the box its own suggestions');
    const names = JSON.parse(items[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
    assert.ok(Array.isArray(names) && names.length > 0 && names.length <= 12, 'up to twelve');
    const known = new Set((catalog.models || []).map((m) => m.name));
    assert.ok(names.some((n) => known.has(n)), 'model names from the catalog');
    process.stdout.write('model composer passed\n');
})().catch((err) => { process.stderr.write(String(err.stack || err)); process.exitCode = 1; });
