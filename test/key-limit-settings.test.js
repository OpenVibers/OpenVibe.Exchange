'use strict';
/**
 * "Stop at $X a day" beside each own key on /privacy/keys: drawn from the `limit` AI puts on each key in its list, saved
 * with PUT /api/v1/me/credentials/:provider/limit and the browser's time zone. Runs the real page routes and the real AI
 * client (server/ai.js) against a stub AI that keeps the keys and answers like AI does.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');
const express = require('express');
const { createPageRoutes } = require('../server/http/pages');
const { createAi } = require('../server/ai');

const secret = 'sk-own-key-never-rendered';
const keys = {
    openai: { usd_per_day: 5, used_usd_today: 4.25, time_zone: 'America/New_York', reached: false, notice: 'You have used 85% of today\'s limit for this key.', unpriced_today: 0 },
    anthropic: { usd_per_day: 1, used_usd_today: 1.2, time_zone: null, reached: true, notice: null, unpriced_today: 2 },
};
const puts = [];
let mode = 'ok';

const stub = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
        const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(body == null ? '' : JSON.stringify(body)); };
        if (req.url === '/api/v1/me/credentials' && req.method === 'GET') {
            return json(200, { credentials: [
                ...Object.entries(keys).map(([provider, limit]) => ({ id: provider, kind: 'api_key', provider, label: provider, hint: '9876', key: secret, limit: { ...limit, day: '2026-12-24' } })),
                // A key read from an AI that has no limit yet: no `limit` on it.
                { id: 'mistral', kind: 'api_key', provider: 'mistral', label: 'mistral' },
                { id: 'cookie_1', kind: 'session_cookie', provider: 'anthropic', created: '2026-12-01' },
            ] });
        }
        const m = /^\/api\/v1\/me\/credentials\/([^/]+)\/limit$/.exec(req.url);
        if (m && req.method === 'PUT') {
            const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
            puts.push({ provider: decodeURIComponent(m[1]), body, auth: req.headers.authorization });
            if (mode === 'gone') return json(404, { code: 'credential.not_found', detail: 'no openai key is stored' });
            const amount = body.usd_per_day == null || body.usd_per_day === '' ? null : Number(body.usd_per_day);
            if (amount !== null && !(Number.isFinite(amount) && amount > 0 && amount <= 1000)) return json(422, { code: 'input.invalid', detail: 'The daily limit must be more than $0 and at most $1000, or empty for none.' });
            const k = keys[decodeURIComponent(m[1])];
            k.usd_per_day = amount;
            if (body.time_zone) k.time_zone = body.time_zone;
            if (mode === 'late') await new Promise((r) => setTimeout(r, 600));
            return json(200, { provider: m[1], limit: k });
        }
        return json(404, { code: 'not_found' });
    });
});

(async () => {
    await new Promise((r) => stub.listen(0, '127.0.0.1', r));
    const config = { baseUrl: 'http://localhost', oauth: {}, networkInternalUrl: 'http://127.0.0.1:9', ai: { url: `http://127.0.0.1:${stub.address().port}`, timeoutMs: 300 } };
    const ai = createAi({ config, log: { warn() {}, info() {}, error() {} } });
    const app = express();
    app.use((req, _res, next) => {
        req.viewer = req.get('x-person') === 'alice' ? { kind: 'user', subject: 'usr_alice', token: 'alice-session' } : { kind: 'anonymous' };
        next();
    });
    app.use(createPageRoutes({ config, ai, network: {}, history: { async capture() {} }, openapi: async () => ({ doc: {} }), chats: {}, adult: {}, sharing: {}, log: console }));
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (provider, fields, headers = {}) => fetch(`${base}/privacy/credentials/${provider}/limit`, {
        method: 'POST', redirect: 'manual', body: new URLSearchParams(fields),
        headers: { 'x-person': 'alice', Origin: 'http://localhost', 'content-type': 'application/x-www-form-urlencoded', ...headers },
    });
    const formOf = (html, provider) => {
        const at = html.indexOf(`action="/privacy/credentials/${provider}/limit"`);
        return at < 0 ? '' : html.slice(at, html.indexOf('</form>', at));
    };
    try {
        // The field beside each own key, drawn from the key list's `limit`.
        let html = await (await fetch(`${base}/privacy/keys`, { headers: { 'x-person': 'alice' } })).text();
        assert.ok(!html.includes(secret), 'a key never renders');
        assert.match(html, /<script src="\/js\/key-limit\.js\?v=[^"]+" defer><\/script>/, 'the page loads the script that sends the browser time zone');
        const openai = formOf(html, 'openai');
        assert.ok(openai.includes('Stop at $') && openai.includes('name="usd_per_day"') && openai.includes('value="5"') && openai.includes('a day'), 'the amount set is in the field');
        assert.ok(openai.includes('name="time_zone" value=""') && openai.includes('data-key-limit'), 'the form carries a time zone for the script to fill');
        assert.ok(openai.includes('$4.25 of $5.00 used today.') && openai.includes('midnight, America/New York'), 'today\'s use and whose day it is');
        assert.ok(openai.includes('used 85% of today'), 'the 80 percent notice shows');
        const anthropic = formOf(html, 'anthropic');
        assert.ok(anthropic.includes('The limit is reached.') && anthropic.includes('midnight, UTC') && anthropic.includes('2 answers today had no price'), 'reached, a key with no zone counts the UTC day, unpriced answers are said');
        assert.strictEqual(formOf(html, 'mistral'), '', 'no field when AI\'s list carries no limit for the key');
        assert.ok(html.includes('A daily limit can\u2019t be set for this key right now.'), 'a missing limit is said, never read as "no limit"');
        assert.strictEqual((html.match(/data-key-limit/g) || []).length, 2, 'no limit field on a browser session cookie');

        // Save: the amount as typed, the browser's zone, the person's own token.
        let res = await post('openai', { usd_per_day: '2.5', time_zone: 'Europe/Berlin' });
        assert.strictEqual(res.status, 303);
        assert.strictEqual(res.headers.get('location'), '/privacy/keys#key-openai');
        assert.deepStrictEqual(puts.at(-1), { provider: 'openai', body: { usd_per_day: '2.5', time_zone: 'Europe/Berlin' }, auth: 'Bearer alice-session' });
        html = await (await fetch(`${base}/privacy/keys`, { headers: { 'x-person': 'alice' } })).text();
        assert.ok(formOf(html, 'openai').includes('value="2.5"') && formOf(html, 'openai').includes('midnight, Europe/Berlin'), 'the page draws the saved limit');

        // Empty is no limit; without JavaScript no zone is sent, so AI keeps the one it has.
        res = await post('openai', { usd_per_day: '', time_zone: '' });
        assert.strictEqual(res.status, 303);
        assert.deepStrictEqual(puts.at(-1).body, { usd_per_day: null });
        assert.strictEqual(keys.openai.time_zone, 'Europe/Berlin');

        // A bad amount goes to AI as typed and is refused there; it never turns into "no limit".
        keys.openai.usd_per_day = 3;
        res = await post('openai', { usd_per_day: 'abc', time_zone: 'Europe/Berlin' });
        assert.strictEqual(res.status, 200);
        assert.strictEqual(puts.at(-1).body.usd_per_day, 'abc');
        html = await res.text();
        assert.ok(html.includes('The daily limit must be more than $0') && formOf(html, 'openai').includes('value="3"'), 'AI\'s reason shows and the limit stays');

        // The key was removed in another tab before Save.
        mode = 'gone';
        html = await (await post('openai', { usd_per_day: '4' })).text();
        assert.ok(html.includes('That key is no longer saved. Nothing was changed.'));

        // AI saves but answers after the timeout: the page does not claim it saved, and draws what AI has now.
        mode = 'late';
        res = await post('openai', { usd_per_day: '7', time_zone: 'Europe/Berlin' });
        html = await res.text();
        assert.strictEqual(res.status, 200);
        assert.ok(html.includes('could not save that limit. The amount shown is the one it has now.'));
        assert.ok(formOf(html, 'openai').includes('value="7"'), 'the redraw reads AI again, so it shows the 7 AI saved');

        // Two clicks at once send the same amount twice; the result is the same limit.
        mode = 'ok';
        const before = puts.length;
        const both = await Promise.all([post('openai', { usd_per_day: '6' }), post('openai', { usd_per_day: '6' })]);
        assert.deepStrictEqual(both.map((r) => r.status), [303, 303]);
        assert.strictEqual(puts.length - before, 2);
        assert.strictEqual(keys.openai.usd_per_day, 6);

        // Only a signed-in person, only from this site.
        const n = puts.length;
        assert.strictEqual((await post('openai', { usd_per_day: '1' }, { 'x-person': 'bob' })).status, 404);
        assert.strictEqual((await post('openai', { usd_per_day: '1' }, { Origin: 'https://evil.example' })).status, 403);
        assert.strictEqual(puts.length, n, 'nothing reached AI');

        // The script fills each limit form's time zone with the browser's.
        const inputs = [{ value: '' }, { value: '' }];
        let selector = '';
        vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/key-limit.js'), 'utf8'), {
            Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: 'Asia/Tokyo' }) }) },
            document: { querySelectorAll: (s) => { selector = s; return inputs; } },
        });
        assert.strictEqual(selector, '[data-key-limit] input[name="time_zone"]');
        assert.deepStrictEqual(inputs.map((i) => i.value), ['Asia/Tokyo', 'Asia/Tokyo']);
    } finally {
        await new Promise((r) => server.close(r));
        await new Promise((r) => stub.close(r));
    }
    process.stdout.write('key-limit-settings: field, save, zone, refusals, late and double answers passed\n');
})().catch((err) => { process.stderr.write(`${err.stack || err}\n`); process.exitCode = 1; });
