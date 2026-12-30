'use strict';
// Which compute price rows are due for a re-read. On today's clock this names them in the test's output, so a stale
// book is seen in every run; it does not fail on the clock, because a row whose page could not be read stays old
// by rule (docs/compute-prices-weekly.md). Nothing here fetches a provider.
const assert = require('node:assert/strict');
const book = require('../server/compute-prices');
const fs = require('node:fs');
const path = require('node:path');

const DAY = book.DAY;
const T0 = Date.parse(book.checked_at);
// The due list on fixed clocks: before, at and after the review date.
assert.deepEqual(book.due(T0).map((p) => p.id), [], 'every row was read on the book\'s day');
assert.equal(book.due(T0 + 7 * DAY - 1).length, 0);
assert.equal(book.due(T0 + 7 * DAY).length, book.prices.length, 'at the review date every row is due');
assert.deepEqual(book.due(T0, [{ id: 'no-date' }]).map((p) => p.id), ['no-date'], 'a row without a review date is due');
assert.deepEqual(book.book(T0).due, []);
// The two 2 vCPU Daytona rows are retired (its page sells by the core since 12-29): the record says so, by id.
for (const id of ['daytona-us-2x4', 'daytona-eu-2x4']) assert.ok(!book.prices.some((p) => p.id === id), `${id} is retired`);
// The review record says when the next review is due, and that is the book's own review date.
const text = fs.readFileSync(path.join(__dirname, '..', 'docs', 'compute-prices-weekly.md'), 'utf8');
const r = { text, next: (text.match(/\*\*Next review due:\*\* (\d{4}-\d{2}-\d{2})/) || [])[1], read: (text.match(/^## (\d{4}-\d{2}-\d{2}) review$/m) || [])[1] };
assert.equal(r.next, new Date(T0 + 7 * DAY).toISOString().slice(0, 10), 'docs/compute-prices-weekly.md names the next due date');
assert.equal(r.read, book.checked_at.slice(0, 10), 'the record is of the book\'s newest reading');
for (const p of book.prices) assert.ok(r.text.includes(p.source), `the record names ${p.source}`);
for (const id of ['daytona-us-2x4', 'daytona-eu-2x4', 'daytona-us-1core-2gb', 'daytona-eu-1core-2gb']) assert.ok(r.text.includes('`' + id + '`'), `the record names ${id}`);

const now = Date.now();
const due = book.due(now);
const days = (p) => Math.floor((now - Date.parse(p.checked_at)) / DAY);
console.log(due.length
    ? `compute-prices-due: ${due.length} of ${book.prices.length} rows due for a re-read: ${due.map((p) => `${p.id} (read ${p.checked_at.slice(0, 10)}, ${days(p)} days)`).join(', ')}`
    : `compute-prices-due: no row due; next review ${r.next}`);
