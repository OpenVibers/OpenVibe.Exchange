'use strict';
/**
 * The owner's plan credits page (12-13, the owner: "free API credits that are included with our Codex and Claude plans …
 * keep track of how many of those we've used each month … preference those when we can"): owner-only, the write is
 * same-origin, the page shows each credit's use against its month and today's pace, and the form sends AI exactly the
 * credit (a switch turned off sends status disabled).
 */
const assert = require('assert');
const express = require('express');
const { createServer } = require('http');
const { createConsoleRoutes } = require('../server/http/console');

const data = {
    credits: [{ provider: 'anthropic', label: 'Claude Max 20x monthly API credits', source_url: 'https://claude.com/changelog/monthly-api-credits-max-team', monthly_usd: 200, resets_day: 7,
        cycle_start: '2026-12-07T00:00:00.000Z', next_grant: '2027-01-07T00:00:00.000Z', days_left: 25, spent_usd: 41.5, left_usd: 158.5, spent_today_usd: 2.1, pace_today_usd: 6.43, within_pace: true }],
    providers: [{ key: 'anthropic', display_name: 'Anthropic' }, { key: 'openai', display_name: 'OpenAI' }, { key: 'deepseek', display_name: 'DeepSeek' }],
};
const admin = [];
const app = express();
app.use((req, res, next) => {
    if (req.get('x-role')) req.viewer = { kind: 'user', subject: 'usr_01ARZ3NDEKTSV4RRFFQ69G5FAV', role: req.get('x-role'), token: 'test-session' };
    next();
});
app.use(createConsoleRoutes({ config: { baseUrl: 'https://openvibe.exchange' }, ai: {
    adminRequest: async (path, options = {}) => { admin.push({ path, options }); return path === '/api/v1/admin/console/credits' && !options.method ? data : { ok: true }; },
    meRequest: async () => ({}),
} }));

(async () => {
    const server = createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + server.address().port;
    const post = (form, origin = 'https://openvibe.exchange') => fetch(base + '/console/credits', { method: 'POST', redirect: 'manual',
        headers: { 'x-role': 'owner', 'content-type': 'application/x-www-form-urlencoded', ...(origin ? { origin } : {}) }, body: new URLSearchParams(form).toString() });
    try {
        for (const role of ['', 'user', 'admin']) {
            assert.strictEqual((await fetch(base + '/console/credits', { headers: role ? { 'x-role': role } : {}, redirect: 'manual' })).status, role ? 403 : 303, `${role || 'signed out'} is not the owner`);
        }
        const html = await (await fetch(base + '/console/credits', { headers: { 'x-role': 'owner' } })).text();
        assert.ok(html.includes('Claude Max 20x monthly API credits'), 'the credit by its name');
        assert.ok(html.includes('$158.50') && html.includes('left of $200.00'), 'what is left of the month');
        assert.ok(html.includes('$2.10 of $6.43'), 'today against today\'s pace');
        assert.ok(html.includes('preferred now'), 'whether the router prefers it now');
        assert.ok(html.includes('Add a plan credit') && html.includes('value="openai"') && !html.includes('name="provider_key" value="anthropic" '), 'add one for a provider that has none');
        assert.ok(html.includes('ex-console-tab is-active') && html.includes('href="/console/credits"'), 'the console\'s tabs');
        assert.ok(!/<select/.test(html), 'no native select');

        assert.strictEqual((await post({ provider_key: 'openai', monthly_usd: '200' }, null)).status, 403, 'same origin only');
        let r = await post({ provider_key: 'openai', monthly_usd: '200', resets_day: '3', label: 'ChatGPT Pro API credits', source_url: '', on: '1' });
        assert.strictEqual(r.status, 303);
        assert.deepStrictEqual(admin.at(-1).options.body, { provider_key: 'openai', monthly_usd: 200, resets_day: 3, label: 'ChatGPT Pro API credits', source_url: null, status: 'active' });
        r = await post({ provider_key: 'anthropic', monthly_usd: '200', resets_day: '7', label: 'Claude Max', source_url: 'https://claude.com/changelog/monthly-api-credits-max-team' });
        assert.strictEqual(admin.at(-1).options.body.status, 'disabled', 'a switch turned off stops the credit');
        console.log('console-credits: owner-only page with use, pace and next grant; the form sends AI the credit');
    } finally { server.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
