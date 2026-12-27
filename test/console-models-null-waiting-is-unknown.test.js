'use strict';
const assert = require('node:assert/strict');
const { MODELS_ALL_MAX, modelsSection } = require('../server/views/console-ai');

const prices = [null, 0, 1, 2];
const html = modelsSection({
    provider: 'selected', page: 1, pages: 1, total: 4, found: 4, per_page: 60, pending_known: false,
    providers: [
        { key: 'selected', count: 4, waiting: null },
        { key: 'waiting', count: 3, waiting: true },
        { key: 'none', count: 2, waiting: false },
    ],
    models: prices.map((pending_prices, i) => ({
        provider: 'selected', model: 'model-' + i, display_name: 'Model ' + i,
        route: { live: true, reasons: [], key_present: true, pending_prices },
    })),
});
const chips = html.split('aria-label="Providers">')[1].split('</nav>')[0];
assert.match(chips, />selected <small>4 · waiting prices unknown<\/small>/);
assert.match(chips, />waiting <small>3 · prices waiting<\/small>/);
assert.match(chips, />none <small>2<\/small>/);
const rows = html.split('<li class="exc-model">').slice(1).map((r) => r.split('</li>')[0]);
assert.equal(rows.length, 4);
assert.match(rows[0], /class="exc-route"[^]*?waiting prices unknown<\/small>/);
assert.doesNotMatch(rows[1], /waiting price/i, 'measured zero is not unknown or waiting');
assert.match(rows[2], /1 waiting price<\/small>/);
assert.match(rows[3], /2 waiting prices<\/small>/);
assert.doesNotMatch(rows[0], /Approve waiting prices/, 'an unknown count never enables price approval');
assert.doesNotMatch(html, /prices waiting for you come first/, 'an unknown count does not promise waiting-first ordering');

const models = Array.from({ length: MODELS_ALL_MAX + 1 }, (_, i) => ({
    provider: ['offline', 'mixed', 'mixed'][i] || 'none', model: 'legacy-' + i,
    route: { live: true, key_present: true, pending_prices: i < 2 ? null : i === 2 ? 2 : 0 },
}));
const legacy = modelsSection({ models }).split('aria-label="Providers">')[1].split('</nav>')[0];
assert.match(legacy, />offline <small>1 · waiting prices unknown<\/small>/);
assert.match(legacy, /aria-current="page">mixed <small>2 · prices waiting<\/small>/, 'one known waiting price wins over unknown');
assert.match(legacy, />none <small>\d+<\/small>/, 'all known-zero members stay quiet');
console.log('console Models: null provider and model waiting counts are shown as unknown, separate from known counts');
