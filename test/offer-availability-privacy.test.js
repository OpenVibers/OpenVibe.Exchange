'use strict';
// A model row's privacy comes from an offer that answers now, in the words its company says. Where no priced offer is up,
// the row falls back to the first offer that is up (PR #502), never to a down one, and that offer's company sentence
// stands where "Anonymized" stood (#583); an offer whose company was not read adds no privacy word to the row.
//   node test/offer-availability-privacy.test.js
const assert = require('assert');
const { modelsPage } = require('../server/views/exchange');

const DOWN_SAYS = 'Keeps what you send, and trains on it.';
const UP_SAYS = 'Keeps what you send for 30 days, and does not train on it.';
const offer = (provider, provider_name, extra = {}) => ({
    provider, provider_name, model: 'x', kind: 'chat', trust: 'first-party', status: 'up', price: null,
    speed: { p50_ms: null, p95_ms: null, ttft_ms: null }, uptime: null, error_rate: null, privacy: { label: 'anonymized' }, data_policy: { trains: null }, ...extra,
});
const catalog = (offers) => ({ count: 1, families: [], models: [{ slug: 'org/model', name: 'Model', family: 'Claude', canonical: 'org/model', requests_7d: 5, offers }] });

// The first offer is down (and priced); the one that answers has no price. The row speaks for the one that answers.
let rows = modelsPage({ catalog: catalog([
    offer('downco', 'Down Co', { status: 'down', price: { in: 1, out: 2, cached: null }, company_says: DOWN_SAYS }),
    offer('upco', 'Up Co', { company_says: UP_SAYS }),
]) });
assert.ok(rows.includes(UP_SAYS), 'the row says what the company of the offer that answers does');
assert.ok(!rows.includes(DOWN_SAYS), 'never the sentence of a down offer');
assert.ok(!/Anonymized/.test(rows), 'the word is gone from the row');

// The offer that answers belongs to a company not read yet: no privacy word, no "null", and still not the down one's.
rows = modelsPage({ catalog: catalog([
    offer('downco', 'Down Co', { status: 'down', price: { in: 1, out: 2, cached: null }, company_says: DOWN_SAYS }),
    offer('upco', 'Up Co'),
]) });
assert.ok(!rows.includes(DOWN_SAYS), 'an unread company does not borrow the down offer\'s sentence');
assert.ok(!/\bnull\b/.test(rows.replace(/<[^>]*>/g, ' ')), 'nothing printed as "null"');
assert.ok(!/Anonymized/.test(rows));

console.log('offer-availability-privacy: a row\'s privacy comes from an offer that answers, in its company\'s words');
