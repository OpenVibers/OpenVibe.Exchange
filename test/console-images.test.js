'use strict';
/**
 * The owner's Images page (12-13, the owner: "make the image model options and configuration completely and vastly
 * adjustable via the admin panel … budget … paid models over free preference for some … not more than like $1 per day"):
 * owner-only, every write same-origin, and each form sends OpenVibe.AI exactly what it should:
 *   - the page shows today's spend against the day budget, every image job with its preference, and every model;
 *   - the budget form posts dollars (empty = no limit);
 *   - a job's form keeps the rest of its owner default (models, fallbacks) and sets prefer, most-a-picture, day budget, size;
 *   - a model's form posts its switch and price.
 */
const assert = require('assert');
const express = require('express');
const { createServer } = require('http');
const { createConsoleRoutes } = require('../server/http/console');

const pick = { model: 'openvibe/auto', source: 'openvibe' };
const overview = {
    budget: { daily_usd: 1, monthly_usd: null, today_usd: 0.27, pictures_today: 9, month_usd: 3.1, pictures_month: 120, left_usd: 0.73, resets: 'midnight UTC' },
    tasks: [
        { name: 'live.rundown.cover', sentence: 'Draw the cover of a stream’s Rundown episode.', prefer: 'quality', size: '1344x768', max_usd_per_picture: 0.04, budget_usd_per_day: 0.4, policy_from: 'built-in', today_usd: 0.24, pictures_today: 6, model: pick },
        { name: 'image.generate', sentence: 'Make an image from a description.', prefer: 'free', size: null, max_usd_per_picture: null, budget_usd_per_day: null, policy_from: 'built-in', today_usd: 0, pictures_today: 0, model: pick },
    ],
    models: [
        { id: 'cloudflare/@cf/black-forest-labs/flux-1-schnell', provider: 'cloudflare', model: '@cf/black-forest-labs/flux-1-schnell', name: 'FLUX.1 schnell', provider_name: 'Cloudflare', on: true, status: 'active', provider_status: 'active', price_per_picture_usd: 0.0007, free: false, note: null },
        { id: 'gemini/gemini-2.5-flash-image', provider: 'gemini', model: 'gemini-2.5-flash-image', name: 'Gemini 2.5 Flash Image', provider_name: 'Google Gemini', on: false, status: 'disabled', provider_status: 'active', price_per_picture_usd: 0.039, free: false, note: 'About $0.039 a picture.' },
    ],
    recent: [{ at: '2026-12-14T03:01:00.000Z', task: 'live.rundown.cover', service: 'live', provider: 'gemini', model: 'gemini-2.5-flash-image', status: 'ok', cost_usd: 0.039, paid_by: 'openvibe' }],
    prefer: [{ value: 'free', label: 'Free first', says: 'cheapest first' }, { value: 'quality', label: 'Best first', says: 'dearest first' }, { value: 'order', label: 'My order', says: 'as listed' }],
};
const saved = { 'live.rundown.cover': { signed_out: pick, signed_in: pick, fallbacks: [{ model: 'gemini/gemini-2.5-flash-image', source: 'openvibe' }], image_model: null, search_engines: [], max_cost_usd: null } };

const admin = [];
const me = [];
const app = express();
app.use((req, res, next) => {
    if (req.get('x-role')) req.viewer = { kind: 'user', subject: 'usr_01ARZ3NDEKTSV4RRFFQ69G5FAV', role: req.get('x-role'), token: 'test-session' };
    next();
});
app.use(createConsoleRoutes({
    config: { baseUrl: 'https://openvibe.exchange' },
    ai: {
        adminRequest: async (path, options = {}) => { admin.push({ path, options }); return path === '/api/v1/admin/console/images' ? overview : { ok: true }; },
        meRequest: async (token, path, options = {}) => { me.push({ token, path, options }); return { tasks: [], defaults: saved }; },
    },
}));

(async () => {
    const server = createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + server.address().port;
    const post = (path, form, origin = 'https://openvibe.exchange') => fetch(base + path, { method: 'POST', redirect: 'manual',
        headers: { 'x-role': 'owner', 'content-type': 'application/x-www-form-urlencoded', ...(origin ? { origin } : {}) }, body: new URLSearchParams(form).toString() });
    try {
        for (const role of ['', 'user', 'admin']) {
            assert.strictEqual((await fetch(base + '/console/images', { headers: role ? { 'x-role': role } : {}, redirect: 'manual' })).status, role ? 403 : 303, `${role || 'signed out'} is not the owner`);
        }
        const page = await fetch(base + '/console/images', { headers: { 'x-role': 'owner' } });
        const html = await page.text();
        assert.strictEqual(page.status, 200, html.slice(0, 300));
        assert.ok(html.includes('$0.27 of $1.00'), 'today against the day budget');
        assert.ok(html.includes('The Rundown’s covers') && html.includes('People’s own pictures'), 'every job, by a name a person reads');
        assert.ok(/name="prefer" value="quality"[^>]*checked/.test(html), 'the job\'s preference is the checked one');
        assert.ok(html.includes('Gemini 2.5 Flash Image') && html.includes('role="switch"'), 'every model with its switch');
        assert.ok(html.includes('href="/console/images"') && html.includes('ex-console-tab is-active'), 'the console\'s tabs, Images active');
        assert.ok(!/<select/.test(html), 'no native select on the page');

        assert.strictEqual((await post('/console/images/budget', { daily_usd: '2' }, null)).status, 403, 'a write needs the same origin');
        let r = await post('/console/images/budget', { daily_usd: '1.50', monthly_usd: '' });
        assert.strictEqual(r.status, 303);
        assert.deepStrictEqual(admin.at(-1).options.body, { daily_usd: 1.5, monthly_usd: null });
        assert.strictEqual(admin.at(-1).path, '/api/v1/admin/console/images/budget');

        r = await post('/console/images/task', { task: 'live.rundown.cover', prefer: 'order', max_usd_per_picture: '0.05', budget_usd_per_day: '0.5', size: '1024x1024' });
        assert.strictEqual(r.status, 303);
        const put = me.find((c) => c.options.method === 'PUT');
        const value = put.options.body.defaults[0].value;
        assert.strictEqual(put.options.body.defaults[0].task, 'live.rundown.cover');
        assert.deepStrictEqual(value.fallbacks, saved['live.rundown.cover'].fallbacks, 'the rest of the owner default is kept');
        assert.deepStrictEqual([value.prefer, value.max_cost_usd, value.budget_usd_per_day, value.size], ['order', 0.05, 0.5, '1024x1024']);

        r = await post('/console/images/model', { provider: 'gemini', model: 'gemini-2.5-flash-image', on: '1', price_per_picture_usd: '0.039' });
        assert.strictEqual(r.status, 303);
        assert.deepStrictEqual(admin.at(-1).options.body, { provider: 'gemini', model: 'gemini-2.5-flash-image', on: true, price_per_picture_usd: 0.039 });
        r = await post('/console/images/model', { provider: 'gemini', model: 'gemini-2.5-flash-image', price_per_picture_usd: '' });
        assert.deepStrictEqual(admin.at(-1).options.body, { provider: 'gemini', model: 'gemini-2.5-flash-image', on: false }, 'an unticked switch turns it off; an empty price is left alone');
        console.log('console-images: owner-only page; budget, job and model forms send AI what they should');
    } finally { server.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
