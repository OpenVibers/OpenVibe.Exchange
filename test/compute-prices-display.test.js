'use strict';
// /compute on fixed clocks (taken over from #526): a row past its review date is shown but never ranked or called
// cheapest, a row older than 14 days says its date plainly, one quiet line counts them, every jump leads to a group. No server, no provider call.
const assert = require('node:assert/strict');
const { parseHTML } = require('linkedom');
const book = require('../server/compute-prices');
const { computePage } = require('../server/views/platform');

const DAY = book.DAY;
const T0 = Date.parse('2026-12-29T00:00:00Z');
const page = (prices, now) => parseHTML(computePage({ prices, checked_at: book.checked_at, now })).document;
const linksWork = (doc) => Array.from(doc.querySelectorAll('.xc-jump a[href^="#"]')).every((a) => !!doc.querySelector(a.getAttribute('href')));
const names = (doc, selector) => Array.from(doc.querySelectorAll(selector)).map((e) => e.closest('.xc-row').querySelector('.xc-t b').textContent);
const stale = (doc) => (doc.querySelector('.xc-stale') || {}).textContent || '';
const reading = (provider, hourly, readAt, expires_at = readAt + 7 * DAY) => ({ id: provider, provider, kind: 'cpu', cpu: 1, ram_mb: 1024,
    hourly, per_second: hourly / 3600, checked_at: new Date(readAt).toISOString(), expires_at, source: 'https://example.test/' });

// The real book, the day it was read: three groups, each jump lands, one cheapest per group, and no line about old
// prices at all. Daytona's computers are priced by the core: shown as cores with their sum, after the vCPU rows, and
// never called cheapest beside them.
let doc = page(book.prices, T0 + 1);
assert.ok(linksWork(doc), 'every jump leads to a group');
assert.deepEqual(Array.from(doc.querySelectorAll('.xc-group')).map((g) => g.id), ['hourly', 'gpu', 'cpu', 'vps']);
assert.equal(doc.querySelectorAll('.is-best').length, 3, 'one current cheapest per kind');
assert.equal(doc.querySelector('.xc-stale'), null, 'no old row: no line');
assert.equal(doc.querySelectorAll('.is-old').length, 0);
const cpuRows = Array.from(doc.querySelectorAll('#cpu .xc-row')).map((r) => r.querySelector('.xc-t small').textContent);
assert.deepEqual(cpuRows.slice(-2), ['1 core · 2 GB memory · US', '1 core · 2 GB memory · EU'], 'core rows follow the vCPU rows');
assert.ok(cpuRows.slice(0, -2).every((t) => /vCPU/.test(t)));
assert.match(doc.querySelector('#cpu .xc-why').textContent, /^\$0\.1008\/h a core \+ 2 × \$0\.0162\/h a GB of memory = \$0\.1332\/h\. A core is 1 or 2 vCPUs/);
// A core is never ranked beside a vCPU, even when it is the lowest price of the group.
const cheapCore = book.prices.map((p) => (p.cores ? { ...p, hourly: .001, per_second: .001 / 3600 } : p));
doc = page(cheapCore, T0 + 1);
assert.deepEqual(names(doc, '#cpu .is-best'), ['Fly.io'], 'the cheapest vCPU row, not the core');
assert.match(doc.querySelector('#gpu').textContent, /Team plan or above/, 'the on-demand GPU says which plan sells it');
assert.match(doc.querySelector('#vps').textContent, /8 GB · 50 GB NVMe · 10 locations/);
// Two rows read 17 days before: one quiet line with the count and the day; the rows keep their marks.
const aged = book.prices.map((p) => (p.cores ? { ...p, checked_at: '2026-12-12T00:00:00Z', expires_at: Date.parse('2026-12-19T00:00:00Z') } : p));
doc = page(aged, T0 + 1);
assert.equal(stale(doc), '2 of 14 prices were last read on 12 December; they are marked below.');
assert.ok(doc.querySelector('.xc-stale svg'), 'with its icon');
assert.deepEqual(names(doc, '.is-old'), ['Daytona', 'Daytona']);
assert.deepEqual(Array.from(doc.querySelectorAll('.is-old')).map((e) => e.textContent), ['Price from 12 Dec 2026, 17 days old', 'Price from 12 Dec 2026, 17 days old']);
assert.deepEqual(names(doc, '#cpu .xc-row').slice(-2), ['Daytona', 'Daytona'], 'old rows come after the current ones');

// Nothing is stale until the review date; at the exact date every row is past it.
const fresh = book.prices;
assert.equal(stale(page(fresh, T0 + 7 * DAY - 1)), '');
doc = page(fresh, T0 + 7 * DAY);
assert.equal(stale(doc), '14 of 14 prices are past their review date; they are marked below.');
assert.equal(doc.querySelectorAll('.is-best').length, 0, 'all past review: no cheapest');
assert.ok(Array.from(doc.querySelectorAll('.is-old')).every((e) => e.textContent === 'Past review date'));
doc = page(fresh, T0 + 15 * DAY);
assert.equal(stale(doc), '14 of 14 prices were last read on 29 December; they are marked below.');
assert.equal(doc.querySelectorAll('.is-old').length, fresh.length);

// Mixed readings: the cheapest is the cheapest current one; a row with no review date counts as past it.
const now = T0 + 20 * DAY;
const warm = [reading('Early', 1, now - 8 * DAY), reading('Later', 2, now - 2 * DAY), reading('Last', 3, now - DAY)];
const before = JSON.stringify(warm);
doc = page(warm, now);
assert.deepEqual(names(doc, '.is-best'), ['Later'], 'an expired lower price is not the cheapest');
assert.deepEqual(names(doc, '.xc-row'), ['Later', 'Last', 'Early']);
assert.deepEqual(names(doc, '.is-old'), ['Early']);
assert.equal(doc.querySelector('.is-old').textContent, 'Past review date');
doc = page(warm.slice().reverse(), now);
assert.deepEqual(names(doc, '.is-best'), ['Later']);
assert.equal(JSON.stringify(warm), before, 'rendering never changes the book');
doc = page([{ ...reading('Missing', .1, now - DAY), expires_at: undefined }, reading('Known', 4, now - DAY)], now);
assert.deepEqual(names(doc, '.is-best'), ['Known']);
assert.deepEqual(names(doc, '.is-old'), ['Missing']);
const undated = { ...reading('Undated', .2, now), checked_at: undefined };
doc = page([undated], now);
assert.equal(stale(doc), '1 of 1 price needs a new reading; it is marked below.');

// No row of a kind: no group and no dead jump.
doc = page(fresh.filter((p) => p.kind !== 'vps'), T0);
assert.equal(doc.querySelector('#vps'), null);
assert.equal(doc.querySelector('a[href="#vps"]'), null);
doc = page([], T0);
assert.ok(linksWork(doc));
assert.equal(doc.querySelector('.is-best'), null);
console.log('compute-prices-display: per-row dates, review cutoff, 14-day notice, cheapest among current, valid jumps');
