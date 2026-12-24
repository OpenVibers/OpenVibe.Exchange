'use strict';
/**
 * The console's Local model (plan new 243): owner-only; AI is asked with the owner named, on the page and on its JSON
 * (the stub refuses as OpenVibe.AI #1039 does without them); a row per caller with calls, time, refusals, this
 * window against its budget, time left and state, people never by id; an older AI (404), an AI that failed and a
 * report without callers are said, never drawn as an empty or "off" model.
 */
const assert = require('assert');
const express = require('express');
const { createServer } = require('http');
const { createConsoleRoutes, READS } = require('../server/http/console');
const { localModelSection, dur } = require('../server/views/console-local-model');

const OWNER = 'usr_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const report = {
    local_model: 'on', local_models: { local: 'on', local2: 'off' }, budgets: 'on', ledger: 'read', unwritten_seconds: 0,
    window: { seconds: 3600, started_at: '2026-12-23T11:00:00.000Z', ends_at: '2026-12-23T12:00:00.000Z' },
    other_callers_budget_seconds: 300, counted_since: '2026-12-23T08:15:00.000Z',
    callers: [
        { caller: 'games', calls: 0, seconds: 0, refused: 0, window_seconds: 0, budget_seconds: 0, left_seconds: 0, state: 'spent' },
        { caller: 'live', calls: 4, seconds: 30.5, refused: 0, window_seconds: 12, budget_seconds: 120, left_seconds: 108, state: 'within' },
        { caller: 'person', calls: 9, seconds: 75, refused: 1, window_seconds: 40, budget_seconds: 300, left_seconds: 260, state: 'within' },
        { caller: 'search', calls: 31, seconds: 912.25, refused: 7, window_seconds: 600, budget_seconds: 600, left_seconds: 0, state: 'spent' },
    ],
    totals: { calls: 44, seconds: 1017.75, refused: 8 },
};
let answer = () => report;
const asked = [];
const app = express();
app.use((req, res, next) => {
    if (req.get('x-role')) req.viewer = { kind: 'user', subject: OWNER, role: req.get('x-role'), token: 'test-session' };
    next();
});
app.use(createConsoleRoutes({ config: { baseUrl: 'https://openvibe.exchange' }, ai: {
    adminRequest: async (path, options = {}) => {
        asked.push({ path, options });
        if (path !== '/api/v1/admin/console/local-model') return {};
        // As OpenVibe.AI answers it: only to Exchange naming the owner.
        if (options.role !== 'owner' || options.subject !== OWNER) throw Object.assign(new Error('Only the owner may read the local model\'s per-caller budgets.'), { status: 403 });
        return answer();
    },
    meRequest: async () => ({}),
} }));

(async () => {
    const server = createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + server.address().port;
    const get = (path, role = 'owner') => fetch(base + path, { headers: role ? { 'x-role': role } : {}, redirect: 'manual' });
    try {
        assert.strictEqual(READS['local-model'], '/api/v1/admin/console/local-model', 'one of the console\'s AI reads');
        assert.strictEqual((await get('/console/local-model', '')).status, 303, 'signed out: sign in first');
        assert.strictEqual((await get('/console/local-model', 'user')).status, 403, 'not the owner');
        assert.strictEqual(asked.length, 0, 'nobody but the owner makes AI read it');

        let r = await get('/console/local-model');
        let html = await r.text();
        assert.strictEqual(r.status, 200, html.slice(0, 300));
        assert.deepStrictEqual(asked.at(-1), { path: '/api/v1/admin/console/local-model', options: { subject: OWNER, role: 'owner' } }, 'AI is asked with the owner named');
        assert.ok(/ex-console-tab is-active" href="\/console\/local-model">Local model</.test(html), 'its own tab, active');
        assert.ok(html.includes('css/console-ai.css'), 'the designed sheet');
        const row = (name) => { const m = html.match(new RegExp(`<tr><th scope="row" class="is-primary" data-label="Caller">${name}</th>(.*?)</tr>`)); assert.ok(m, `a row for ${name}`); return m[1]; };
        const search = row('search');
        assert.ok(search.includes('>31<') && search.includes('15 min 12 s') && search.includes('>7<'), 'search: calls, time used, turned away');
        assert.ok(search.includes('10 min of 10 min') && search.includes('aria-valuenow="600"'), 'search: this window against its budget');
        assert.ok(search.includes('data-label="Left">0 s<') && search.includes('Used up'), 'search: nothing left, used up');
        const live = row('live');
        assert.ok(live.includes('12 s of 2 min') && live.includes('data-label="Left">1 min 48 s<') && live.includes('Within budget'), 'live: within, its time left');
        assert.ok(row('People').includes('40 s of 5 min'), 'people together, by a word');
        assert.ok(row('games').includes('0 s of 0 s') && !row('games').includes('ovk-meter'), 'a zero budget: no meter that divides by it');
        assert.ok(!/usr_[0-9A-Z]{26}/.test(html.replace(/<details[\s\S]*?<\/details>/, '')), 'no person by id');
        assert.ok(html.includes('1 h, ends 12:00 UTC') && html.includes('5 min a window'), 'the window and anyone else\'s budget');
        assert.ok(html.includes('>44<') && html.includes('16 min 58 s'), 'the totals');
        assert.ok(html.includes('count from 2026-12-23 08:15 UTC'), 'since when it counts');
        assert.ok(!html.includes('No budgets are set'), 'budgets on: no budgets-off note');

        r = await get('/console/data/local-model');
        assert.strictEqual(r.status, 200, 'the JSON twin asks as the owner too');
        assert.deepStrictEqual((await r.json()).totals, report.totals);
        assert.deepStrictEqual(asked.at(-1).options, { subject: OWNER, role: 'owner' });

        // Budgets off, the ledger unread, a part not written: said in words.
        answer = () => ({ ...report, budgets: 'off', ledger: 'off', other_callers_budget_seconds: null,
            callers: [{ caller: 'chat', calls: 2, seconds: 3.25, refused: 0, window_seconds: 3.25, budget_seconds: null, left_seconds: null, state: 'no_budget' }], totals: { calls: 2, seconds: 3.25, refused: 0 } });
        html = await (await get('/console/local-model')).text();
        assert.ok(html.includes('No budgets are set') && row('chat').includes('No budget') && row('chat').includes('data-label="Left">—<'), 'no budget: nothing left to count');
        answer = () => ({ ...report, ledger: 'unreadable', callers: [{ ...report.callers[3], state: 'unchecked' }] });
        html = await (await get('/console/local-model')).text();
        assert.ok(html.includes('could not be read, so callers with a budget are turned away') && row('search').includes('Not checked'), 'an unread ledger is not "within"');
        answer = () => ({ ...report, ledger: 'unwritten', unwritten_seconds: 42 });
        assert.ok((await (await get('/console/local-model')).text()).includes('42 s of used time is not saved yet'), 'unsaved time is said');
        answer = () => ({ ...report, callers: [], totals: { calls: 0, seconds: 0, refused: 0 } });
        assert.ok((await (await get('/console/local-model')).text()).includes('No app has used the local model'), 'no caller yet');

        // An AI from before this read (404), one that failed, and a report without callers are never an empty model.
        for (const [fail, status] of [[Object.assign(new Error('no such console section'), { status: 404 }), 404], [Object.assign(new Error('AI timed out'), { status: 504 }), 502]]) {
            answer = () => { throw fail; };
            r = await get('/console/local-model');
            html = await r.text();
            assert.strictEqual(r.status, status);
            assert.ok(html.includes(fail.message) && !html.includes('No app has used') && !html.includes('No budgets are set'), `${status}: the failure, not an empty report`);
        }
        answer = () => ({ local_model: 'on' });
        html = await (await get('/console/local-model')).text();
        assert.ok(html.includes('sent no local model report') && !html.includes('ovk-table'), 'a report without callers is said');

        assert.strictEqual(dur(59.6), '1 min', 'rounded before it is split');
        assert.strictEqual(dur(1799.6), '30 min', 'never "29 min 60 s"');
        assert.strictEqual(dur(7199.8), '2 h', 'never "1 h 60 min"');
        assert.strictEqual(dur(3720), '1 h 2 min');
        assert.strictEqual(dur(4.25), '4.3 s');
        assert.strictEqual(dur(null), '—');
        assert.ok(localModelSection({}).includes('sent no local model report'));
        console.log('console-local-model: owner-only, asked as the owner on page and JSON; per caller use, budget, left and state; failures said');
    } finally { server.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
