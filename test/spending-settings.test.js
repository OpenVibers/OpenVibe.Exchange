'use strict';
// Which services may spend your Vibes on AI (12-11, "you start it, your Vibes pay"; OpenVibe.AI #836, /api/v1/me/spend):
// the page lists the services with their state and cap, a yes and an off go to AI with the person's own session, a
// signed-out person is sent to sign in, a post from another site is refused, and a page says when paying with Vibes is
// not switched on yet.
const assert = require('assert');
const express = require('express');
const { createServer } = require('http');
const { createPageRoutes } = require('../server/http/pages');

const calls = [];
let consents = [{ service: 'codes', name: 'OpenVibe.Codes', task_cap_vibes: 250, task_cap_usd: 2.5, day_cap_vibes: 1000 }];
let creditsOn = false;
const app = express();
app.use((req, _res, next) => {
    req.viewer = req.get('x-person') === 'alice' ? { kind: 'user', subject: 'usr_alice', token: 'alice-session' } : { kind: 'anonymous' };
    next();
});
app.use(createPageRoutes({
    config: { baseUrl: 'http://localhost' },
    ai: {
        async meRequest(token, path, { method = 'GET', body } = {}) {
            calls.push({ token, path, method, body });
            if (path === '/api/v1/me/spend' && method === 'GET') return { services: consents, credits_on: creditsOn };
            const m = /^\/api\/v1\/me\/spend\/([a-z-]+)$/.exec(path);
            if (m && method === 'PUT') {
                if (body.task_cap_vibes > 10000) { const e = new Error('task_cap_vibes must be a whole number from 1 to 10000'); e.status = 422; throw e; }
                consents = consents.filter((c) => c.service !== m[1]).concat([{ service: m[1], task_cap_vibes: body.task_cap_vibes, day_cap_vibes: body.day_cap_vibes || null }]);
                return consents[consents.length - 1];
            }
            if (m && method === 'DELETE') { consents = consents.filter((c) => c.service !== m[1]); return { service: m[1], on: false }; }
            throw new Error(`unexpected ${method} ${path}`);
        },
    },
    network: {}, history: { async capture() {} }, openapi: async () => ({ doc: {} }),
    chats: {}, adult: {}, sharing: {}, log: console,
}));

(async () => {
    const server = createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (path, form, headers = {}) => fetch(`${base}${path}`, { method: 'POST', redirect: 'manual',
        headers: { 'x-person': 'alice', 'content-type': 'application/x-www-form-urlencoded', origin: 'http://localhost', 'sec-fetch-site': 'same-origin', ...headers }, body: new URLSearchParams(form) });
    try {
        const guest = await fetch(`${base}/privacy/spending`, { redirect: 'manual' });
        assert.strictEqual(guest.status, 303, 'signed out: sign in first');

        const page = await fetch(`${base}/privacy/spending`, { headers: { 'x-person': 'alice' } });
        const html = await page.text();
        assert.strictEqual(page.status, 200);
        assert.match(html, /Services that may spend your Vibes/);
        assert.match(html, /id="spend-codes"[\s\S]*?May spend your Vibes[\s\S]*?<option value="250" selected>250 Vibes \(\$2\.50\)/, 'Codes is on at 250 Vibes');
        assert.match(html, /id="spend-actor"[\s\S]*?Free allowance only[\s\S]*?Let it spend my Vibes/, 'Actor is off');
        assert.match(html, /id="spend-blog"[\s\S]*?OpenVibe\.Blog/, 'Blog is listed (12-13)');
        // 12-13: a daily limit beside the task's; Codes's is 1,000 Vibes, a new yes starts at $5 a day.
        assert.match(html, /id="spend-codes"[\s\S]*?At most, a day<select name="day_cap_vibes">[\s\S]*?<option value="1000" selected>1,000 Vibes \(\$10\.00\)/, 'Codes: 1,000 Vibes a day');
        assert.match(html, /id="spend-actor"[\s\S]*?<option value="500" selected>500 Vibes \(\$5\.00\)/, 'a new yes starts at $5 a day');
        assert.match(html, /<option value="0">No daily limit<\/option>/);
        assert.match(html, /not switched on yet/, 'says when paying with Vibes is not on yet');
        assert.ok(calls.every((c) => c.token === 'alice-session'), "always the person's own session");

        const yes = await post('/privacy/spending/actor', { task_cap_vibes: '100', day_cap_vibes: '500' });
        assert.strictEqual(yes.status, 303);
        assert.strictEqual(yes.headers.get('location'), '/privacy/spending#spend-actor');
        assert.deepStrictEqual(calls.at(-1), { token: 'alice-session', path: '/api/v1/me/spend/actor', method: 'PUT', body: { task_cap_vibes: 100, day_cap_vibes: 500 } });
        await post('/privacy/spending/actor', { task_cap_vibes: '100', day_cap_vibes: '0' });
        assert.strictEqual(calls.at(-1).body.day_cap_vibes, 0, 'No daily limit is 0');
        await post('/privacy/spending/actor', { task_cap_vibes: '100' });
        assert.ok(!('day_cap_vibes' in calls.at(-1).body), 'a form without the field leaves the daily limit as it was');

        const off = await post('/privacy/spending/codes/off', {});
        assert.strictEqual(off.status, 303);
        assert.deepStrictEqual(calls.at(-1), { token: 'alice-session', path: '/api/v1/me/spend/codes', method: 'DELETE', body: undefined });

        const bad = await post('/privacy/spending/codes', { task_cap_vibes: '999999' });
        assert.strictEqual(bad.status, 200);
        assert.match(await bad.text(), /from 1 to 10000/, "AI's refusal said in words");

        const n = calls.length;
        const foreign = await post('/privacy/spending/codes', { task_cap_vibes: '100' }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
        assert.notStrictEqual(foreign.status, 303, 'another site cannot say yes for them');
        assert.strictEqual(calls.length, n, 'and AI was never asked');

        creditsOn = true;
        assert.doesNotMatch(await (await fetch(`${base}/privacy/spending`, { headers: { 'x-person': 'alice' } })).text(), /not switched on yet/);
    } finally {
        server.close();
    }
    process.stdout.write('spending-settings: the services, a yes, an off, a refused cap and another site refused\n');
})().catch((e) => { console.error(e); process.exit(1); });
