'use strict';
// Read-only regression checks: use the dated price book, and ordinary invented
// numbers to exercise the public view. No server boot or provider calls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { parseHTML } = createRequire(require.resolve('openvibe-shared/package.json'))('linkedom');
const book = require('../server/compute-prices');
const { computePage } = require('../server/views/platform');
const { assertBook } = require('./helpers/compute-readings');

const due = assertBook(book);
const page = (prices, now) => parseHTML(computePage({ prices, checked_at: book.checked_at, now })).document;
const linksWork = (doc) => Array.from(doc.querySelectorAll('.xc-jump a[href^="#"]')).every(a => !!doc.querySelector(a.getAttribute('href')));
const names = (doc, selector) => Array.from(doc.querySelectorAll(selector)).map(e => e.closest('.xc-row').querySelector('.xc-t b').textContent);
let doc = page(book.prices, due - 1);
assert.ok(linksWork(doc), 'every visible group jump leads to a visible group');
assert.equal(doc.querySelector('a[href="#vps"]'), null, 'no VPS jump when there is no USD VPS row');
assert.equal(doc.querySelector('#vps'), null);
assert.equal(doc.querySelector('.xc-stale'), null);
assert.equal(doc.querySelectorAll('.is-best').length, 2, 'one current reading marked per present kind');
const vps = { id: 'fixture-vps', provider: 'Fixture VPS', kind: 'vps', ram_mb: 128, disk_gb: 1,
    hourly: .000136, per_second: .000136 / 3600, checked_at: book.checked_at, expires_at: due, source: 'https://example.test/' };
doc = page([vps, ...book.prices], due - 1);
assert.ok(linksWork(doc) && doc.querySelector('a[href="#vps"]') && doc.querySelector('#vps'), 'a real group in the input keeps its jump');
assert.match(doc.querySelector('#vps').textContent, /\$0\.000136/);
assert.match(doc.querySelector('#vps').textContent, /128 MB · 1 GB NVMe/);
assert.doesNotMatch(doc.querySelector('#vps').textContent, /\$0\.000\/hour/);

const reading = (provider, hourly, expires_at) => ({ id: provider, provider, kind: 'cpu', cpu: 1, ram_mb: 1024,
    hourly, per_second: hourly / 3600, checked_at: book.checked_at, expires_at, source: 'https://example.test/' });
const warm = [reading('Early', 1, due), reading('Later', 2, due + 20), reading('Last', 3, due + 40)];
const before = JSON.stringify(warm);
doc = page(warm, due - 1);
assert.deepEqual(names(doc, '.is-best'), ['Early']);
assert.equal(doc.querySelector('.xc-stale'), null);
doc = page(warm, due);
assert.deepEqual(names(doc, '.is-best'), ['Later'], 'exact cutoff excludes expired lowest reading');
assert.deepEqual(names(doc, '.xc-expired'), ['Early']);
assert.deepEqual(names(doc, '.xc-row'), ['Later', 'Last', 'Early'], 'historical rows follow current rows without price ranking');
doc = page(warm, due + 40);
assert.deepEqual(names(doc, '.is-best'), [], 'all expired: no Cheapest badge even on a warm list');
assert.deepEqual(names(doc, '.xc-expired'), ['Early', 'Later', 'Last']);
assert.ok(doc.querySelector('.xc-stale'));
assert.equal(JSON.stringify(warm), before, 're-rendering across the deadline never mutates the cached readings');
doc = page(warm.slice().reverse(), due + 1);
assert.deepEqual(names(doc, '.is-best'), ['Later'], 'reversed input retains the current lowest reading');
doc = page([reading('Missing', .1, undefined), reading('Known', 4, due + 20)], due);
assert.deepEqual(names(doc, '.is-best'), ['Known']);
assert.deepEqual(names(doc, '.xc-expired'), ['Missing']);
doc = page([], due);
assert.ok(linksWork(doc), 'empty book has no dead jump');
assert.equal(doc.querySelector('.is-best'), null);

const route = fs.readFileSync(path.join(__dirname, '..', 'server', 'http', 'pages.js'), 'utf8')
    .match(/r\.get\('\/compute',[\s\S]*?\n    \}\);/)[0];
assert.match(route, /Historical base compute price readings/);
assert.doesNotMatch(route, /TierHive|small VPS costs/);
const terms = fs.readFileSync(path.join(__dirname, '..', 'docs', 'compute-prices-weekly.md'), 'utf8');
assert.match(terms, /2026-12-28/);
assert.match(terms, /https:\/\/tierhive\.com\/\)\s+identifies one token as one US dollar and states a \$3 minimum top-up/);
assert.match(terms, /https:\/\/www\.daytona\.io\/docs\/billing#balances\)\s+excludes GPU sandboxes from free-credit use/);
console.log('compute-prices-display: dated book, valid jumps, fresh/cutoff/mixed/all/unknown readings and public terms passed');
