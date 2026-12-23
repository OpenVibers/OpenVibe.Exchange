'use strict';
/**
 * The Abuse page's review queue (plan 207): the owner sees each open abuse case OpenVibe.AI opened (AI #961) and
 * gives it one disposition, Acknowledge, Dismiss or Escalate, with a note. The write is same-origin and owner-only,
 * a second answer to the same case (a double click, a retry after a lost reply) never reads as saved, and a queue that
 * could not be read is said, never drawn as an empty one.
 *   node test/console-abuse-review.test.js
 */
const assert = require('assert');
const express = require('express');
const { createServer } = require('http');
const { createConsoleRoutes } = require('../server/http/console');

const OWNER = 'usr_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const REVIEW = '/api/v1/admin/console/abuse-review';
const fresh = () => [
    { id: 7, kind: 'asn', reason: 'velocity', asn: 13335, tier: 'new', hosting: true, shared: false, accounts: null, trace: 't1', status: 'open', events: 12, note: null, reviewed_by: null, reviewed_at: null, first_at: '2026-12-23T09:00:00.000Z', last_at: '2026-12-23T09:14:00.000Z' },
    { id: 8, kind: 'input', reason: 'velocity', asn: 3320, tier: 'established', hosting: false, shared: false, accounts: null, trace: 't2', status: 'open', events: 1, note: null, reviewed_by: null, reviewed_at: null, first_at: '2026-12-23T09:05:00.000Z', last_at: '2026-12-23T09:05:00.000Z' },
];
// A fake AI that behaves like AI's disposeCase: only an open case takes a disposition (409 after), an unknown one 404.
const ai = { cases: fresh(), calls: [], reviewDown: false, loseReply: false, delayMs: 0 };
const fail = (status, message) => Object.assign(new Error(message), { status });
const counts = () => ai.cases.reduce((m, c) => ({ ...m, [c.status]: (m[c.status] || 0) + 1 }), {});
const adminRequest = async (path, options = {}) => {
    ai.calls.push({ path, options });
    if (path.split('?')[0] === '/api/v1/admin/console/abuse') return { report: { day: '2026-12-23', events: [], devices: 3 } };
    if (path === REVIEW) {
        if (ai.reviewDown) throw fail(502, 'AI admin data is unavailable.');
        return { cases: ai.cases.map((c) => ({ ...c })), counts: counts() };
    }
    const m = path.match(/^\/api\/v1\/admin\/console\/abuse-review\/(\d+)\/disposition$/);
    if (m && options.method === 'POST') {
        await new Promise((r) => setTimeout(r, ai.delayMs));
        const c = ai.cases.find((x) => x.id === Number(m[1]));
        if (!c) throw fail(404, 'AI admin data is unavailable.');
        if (c.status !== 'open') throw fail(409, 'AI admin data is unavailable.');
        Object.assign(c, { status: options.body.status, note: options.body.note, reviewed_by: 'svc:exchange', reviewed_at: '2026-12-23T10:00:00.000Z' });
        if (ai.loseReply) throw new Error('The operation was aborted due to timeout');
        return { id: c.id, status: c.status };
    }
    throw fail(404, 'no such read');
};

const app = express();
app.use((req, res, next) => {
    if (req.get('x-role')) req.viewer = { kind: 'user', subject: OWNER, role: req.get('x-role'), token: 'test-session' };
    next();
});
app.use(createConsoleRoutes({ config: { baseUrl: 'https://openvibe.exchange' }, ai: { adminRequest, meRequest: async () => ({}) }, fetchImpl: async () => { throw new Error('no network'); }, log: { warn() {}, error() {} } }));

(async () => {
    const server = createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const page = async (path = '/console/abuse') => { const r = await fetch(base + path, { headers: { 'x-role': 'owner' } }); return { status: r.status, html: await r.text() }; };
    const post = async (id, form, { origin = 'https://openvibe.exchange', role = 'owner' } = {}) => {
        const r = await fetch(`${base}/console/abuse/review/${id}`, { method: 'POST', redirect: 'manual',
            headers: { ...(role ? { 'x-role': role } : {}), 'content-type': 'application/x-www-form-urlencoded', ...(origin ? { origin } : {}) }, body: new URLSearchParams(form).toString() });
        return { status: r.status, location: r.headers.get('location'), html: await r.text() };
    };
    const writes = () => ai.calls.filter((c) => c.options.method === 'POST');
    const caseBlock = (html, id) => (html.match(new RegExp(`<li class="ex-abuse-case[^"]*" id="case-${id}">[\\s\\S]*?</li>`)) || [''])[0];
    try {
        // The queue on the Abuse page: each open case in words, with its three dispositions.
        let { status, html } = await page();
        assert.strictEqual(status, 200);
        assert.ok(html.includes('Review queue'), 'the Abuse page has the review queue');
        assert.ok(html.includes('2 open · 0 acknowledged · 0 dismissed · 0 escalated'), 'the counts per status');
        const seven = caseBlock(html, 7);
        assert.ok(seven.includes('Token spike from one network') && seven.includes('ASN 13335') && seven.includes('12 events') && seven.includes('data centre'), 'a case reads as its signal and facts');
        assert.ok(caseBlock(html, 8).includes('The same request again and again'), 'a repeated input reads in words');
        assert.ok(seven.includes('action="/console/abuse/review/7"'), 'a case posts its own disposition');
        for (const [value, label] of [['acknowledged', 'Acknowledge'], ['dismissed', 'Dismiss'], ['escalated', 'Escalate']]) {
            assert.ok(new RegExp(`name="status" value="${value}"[^>]*>[\\s\\S]*?${label}`).test(seven), `${label} is a button on the case`);
        }
        assert.ok(seven.includes('name="note"'), 'a note goes with it');

        // Owner only, same origin only: nothing reaches AI otherwise.
        assert.strictEqual((await post(7, { status: 'dismissed' }, { role: '' })).status, 404, 'signed out');
        assert.strictEqual((await post(7, { status: 'dismissed' }, { role: 'admin' })).status, 403, 'not the owner');
        assert.strictEqual((await post(7, { status: 'dismissed' }, { origin: null })).status, 403, 'no origin');
        assert.strictEqual((await post(7, { status: 'dismissed' }, { origin: 'https://evil.example' })).status, 403, 'another origin');
        let r = await post(7, { status: 'deleted' });
        assert.strictEqual(r.status, 422, 'only the three dispositions');
        assert.ok((await post('1e3', { status: 'dismissed' })).status === 422, 'an exact case id only');
        assert.strictEqual(writes().length, 0, 'AI was not asked to write anything yet');

        // A disposition: AI gets the status, the note and who asked; the page that follows says what AI now holds.
        r = await post(7, { status: 'dismissed', note: '  a school network on exam day  ' });
        assert.strictEqual(r.status, 303);
        assert.strictEqual(r.location, '/console/abuse?reviewed=7#review');
        assert.deepStrictEqual(writes().at(-1), { path: `${REVIEW}/7/disposition`, options: { method: 'POST', subject: OWNER, body: { status: 'dismissed', note: 'a school network on exam day' } } });
        ({ html } = await page('/console/abuse?reviewed=7'));
        assert.ok(html.includes('Case marked dismissed.'), 'the saved disposition is confirmed');
        const done7 = caseBlock(html, 7);
        assert.ok(done7.includes('Dismissed by the Exchange console') && done7.includes('a school network on exam day'), 'a reviewed case shows by whom and the note');
        assert.ok(!done7.includes('<form'), 'a reviewed case has no buttons left');
        assert.ok(!(await page('/console/abuse?reviewed=8')).html.includes('Case marked'), 'an open case is never confirmed as reviewed');

        // Twice at once (a double click): AI takes one; the other never reads as saved.
        ai.delayMs = 30;
        const both = await Promise.all([post(8, { status: 'escalated' }), post(8, { status: 'acknowledged' })]);
        ai.delayMs = 0;
        assert.deepStrictEqual(both.map((x) => x.status).sort(), [303, 409], 'one saved, one refused');
        const second = both.find((x) => x.status === 409);
        assert.ok(second.html.includes('That case was already reviewed') && !second.html.includes('Case marked'), 'the second answer says so');
        const held = ai.cases.find((c) => c.id === 8).status;
        assert.ok(caseBlock(second.html, 8).includes(held[0].toUpperCase() + held.slice(1)), 'and shows the disposition AI kept');

        // A lost reply: AI saved, Exchange never heard. The page does not claim either way; it shows the case as it is.
        ai.cases.push({ ...fresh()[0], id: 9, status: 'open' });
        ai.loseReply = true;
        r = await post(9, { status: 'acknowledged' });
        ai.loseReply = false;
        assert.strictEqual(r.status, 502);
        assert.ok(r.html.includes('OpenVibe.AI did not save the review') === true && !r.html.includes('Case marked'), 'no saved claim');
        assert.ok(caseBlock(r.html, 9).includes('Acknowledged by') && !caseBlock(r.html, 9).includes('<form'), 'the re-read shows it reviewed, not open');
        r = await post(9, { status: 'acknowledged' });
        assert.strictEqual(r.status, 409, 'the retry is not a second disposition');

        assert.strictEqual((await post(404, { status: 'dismissed' })).status, 404, 'a case that is gone');

        // A queue AI could not read is not an empty queue.
        ai.reviewDown = true;
        ({ status, html } = await page());
        ai.reviewDown = false;
        assert.strictEqual(status, 200, 'the rest of the Abuse page still opens');
        assert.ok(html.includes('The review queue could not be read'), 'the failed read is said');
        assert.ok(!html.includes('No open cases'), 'never shown as no cases');

        ai.cases = ai.cases.map((c) => ({ ...c, status: 'dismissed' }));
        assert.ok((await page()).html.includes('No open cases.'), 'an empty queue says so');
        console.log('console-abuse-review: open cases with three dispositions, owner and same-origin only, a second answer refused, a failed read said');
    } finally { server.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
