'use strict';
// Plan item 36, "Set and verify provider spending limits": the owner console's Providers page shows what each spend cap
// really holds, from OpenVibe.AI's read-only cap-coverage read. A cap is never shown as covering more than AI says: a
// failed read and a partly read answer are said in words. Then real Chrome at 390 and 1280 px, dark and light: no
// sideways scroll, a 44 px fold, readable text.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const { createConsoleRoutes } = require('../server/http/console');
const { capCoverageSection } = require('../server/views/console-cap-coverage');

const COVERAGE = '/api/v1/admin/console/cap-coverage';
const fakeSecret = 'AIza-provider-secret-must-never-render';
const LONG = 'gemini-tts-voices-with-a-very-long-provider-key-name-that-must-wrap';
const answer = {
    complete: true, unavailable: [],
    keys: [
        { key_ref: 'vault:gemini', key_verified: true, billing_account: null, state: 'partly_capped', providers: [
            { provider: 'gemini', display_name: 'Gemini', class: 'paid', availability: 'available', vendor: 'googleapis.com', cap: null },
            { provider: 'google-tts', display_name: 'Google TTS', class: 'paid', availability: 'available', vendor: 'googleapis.com', cap: { monthly_usd: 10, daily_usd: null }, spent: { today_usd: 0.1, month_usd: 2.25 }, over: false },
            { provider: LONG, display_name: LONG, class: 'paid', availability: 'available', vendor: 'googleapis.com', cap: null },
        ] },
    ],
    not_paid_per_key: [],
    route_caps: [{ task_kind: 'voice', monthly_usd: 10, counts: [{ route: 'default.voice', held: [], counted: [], spent_usd: 1.5, reached: false }], not_held: [], recorded_not_counted: [], same_work_not_counted: [] }],
    gaps: [
        { kind: 'shared_key', key_ref: 'vault:gemini', text: 'gemini spends on the same key as google-tts (vault:gemini) with no cap: the cap on google-tts does not stop it.' },
        { kind: 'same_company', vendor: 'googleapis.com', verified: false, text: 'gemini, google-tts use 2 different keys at Google (googleapis.com). Those keys may bill one project.' },
    ],
    summary: { paid_providers: 3, capped_providers: 1, route_caps: 1, gaps: 2 },
};

let mode = 'full';
const calls = [];
const app = express();
app.use((req, _res, next) => { req.viewer = { kind: 'user', subject: 'usr_01JAB2C3D4E5F6G7H8J9K0MNPX', role: 'owner', displayName: 'Owner' }; next(); });
app.use(createConsoleRoutes({
    config: { baseUrl: 'https://openvibe.exchange' },
    ai: { async adminRequest(p, options = {}) {
        calls.push({ path: p, method: options.method || 'GET' });
        if (p === COVERAGE) {
            if (mode === 'missing') throw Object.assign(new Error('Not Found'), { status: 404 });
            if (mode === 'partial') return { ...answer, complete: false, unavailable: ['provider_keys'], gaps: [{ kind: 'lookup_failed', part: 'provider_keys', text: 'Which key each provider sends could not be read.' }] };
            return { ...answer, keys: answer.keys.map((k) => ({ ...k, api_key: fakeSecret })) };
        }
        if (p === '/api/v1/admin/console/owner-inference') return { providers: [] };
        return { providers: [{ key: 'gemini', status: 'active', api_key: fakeSecret }] };
    } },
}));

(async () => {
    const server = http.createServer(app);
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const base = `http://127.0.0.1:${server.address().port}`;
    const get = async () => { const r = await fetch(`${base}/console/providers`); return { status: r.status, html: await r.text() }; };
    let full;
    try {
        full = await get();
        assert.strictEqual(full.status, 200, full.html);
        assert.ok(calls.some((c) => c.path === COVERAGE), 'the Providers page reads AI\'s cap coverage');
        assert.ok(calls.every((c) => c.method === 'GET'), 'reading the page writes nothing: no cap is set or raised');
        assert.ok(full.html.includes('id="cap-coverage"') && full.html.includes('What each cap holds'), 'the section is on the page');
        assert.ok(full.html.includes('Same key, one cap') && full.html.includes('the cap on google-tts does not stop it'), 'a shared-key gap is named, in AI\'s words');
        assert.ok(full.html.includes('Same company, not verified') && full.html.includes('may bill one project'), 'a same-company gap says it is not verified');
        assert.ok(full.html.includes('vault:gemini') && full.html.includes('Partly capped'), 'the key name and its state');
        assert.ok(full.html.includes('$2.25 of $10.00 this month'), 'a capped provider shows its spend against its cap');
        assert.ok(full.html.includes('default.voice') && full.html.includes('$1.50 of $10.00'), 'a Setup cap shows the route it counts');
        assert.ok(full.html.includes('<dd>3</dd>') && full.html.includes('paid providers'), 'the summary counts');
        assert.ok(!full.html.includes(fakeSecret), 'no key value reaches the page');
        assert.ok(full.html.indexOf('id="cap-coverage"') < full.html.indexOf('On the Exchange'), 'the coverage comes before the provider cards');

        mode = 'partial';
        const partial = await get();
        assert.strictEqual(partial.status, 200);
        assert.ok(partial.html.includes('Part of this was not read (provider_keys)') && partial.html.includes('Do not read it as full coverage'), 'a partly read answer says so');
        assert.ok(!partial.html.includes('No gap found'), 'a partly read answer never claims no gap');

        mode = 'missing';
        const missing = await get();
        assert.strictEqual(missing.status, 200, 'the page still renders when AI does not answer the coverage read');
        assert.ok(missing.html.includes('OpenVibe.AI did not say what each cap holds'), 'a failed read is said, never shown as covered');
        assert.ok(missing.html.includes('On the Exchange'), 'the provider cards still show');

        assert.ok(capCoverageSection({ complete: true, unavailable: [], keys: [], route_caps: [], gaps: [], summary: {} }).includes('No gap found'), 'a full answer with no gap says so');
        assert.ok(capCoverageSection({ gaps: [{ kind: 'x', text: '<script>' }] }).includes('&lt;script&gt;'), 'AI\'s text is escaped');
    } finally { await new Promise((ok) => server.close(ok)); }
    console.log('console-cap-coverage: the section, its gaps, a partial and a failed read passed');

    // ── Real Chrome: 390 and 1280 px, dark and light ──
    const h = require('openvibe-shared/browser-harness');
    if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) { console.log('console-cap-coverage: browser part skipped (no Chrome)'); return; }
    const css = {
        '/kit.css': fs.readFileSync(path.join(path.dirname(require.resolve('openvibe-shared/browser-harness')), 'kit.css'), 'utf8'),
        '/console-ai.css': fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'console-ai.css'), 'utf8'),
    };
    const LIGHT = '--bg-primary:#ffffff;--bg-secondary:#f4f6fa;--text-primary:#0f172a;--text-secondary:#475569;--text-muted:#64748b;--accent:#2563eb';
    const section = capCoverageSection(answer) + capCoverageSection(null);
    const doc = (theme) => `<!doctype html><html lang="en"${theme === 'light' ? ' data-theme="paper" data-theme-mode="light"' : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>t</title>
<link rel="stylesheet" href="/kit.css"><link rel="stylesheet" href="/console-ai.css">
<style>:root{${theme === 'light' ? LIGHT : ''}}body{margin:0;background:var(--ovk-bg);color:var(--ovk-text)}</style></head>
<body class="ovk"><main class="ex-wrap" style="padding:0 16px"><div class="exc">${section}</div></main></body></html>`;
    const site = http.createServer((req, res) => {
        if (css[req.url]) { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(css[req.url]); }
        res.writeHead(200, { 'content-type': 'text/html' }); res.end(doc(req.url === '/light' ? 'light' : 'dark'));
    });
    const measure = `(() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const page = rgba(getComputedStyle(document.body).backgroundColor);
  document.querySelectorAll('details').forEach((d) => { d.open = true; });
  const x0 = window.scrollX; window.scrollTo(100000, window.scrollY); const scrollX = window.scrollX; window.scrollTo(x0, window.scrollY);
  const width = document.documentElement.clientWidth;
  const wide = [...document.querySelectorAll('.exc-cov *')].filter((e) => e.getBoundingClientRect().right > width + 0.5).map((e) => e.className || e.tagName);
  const summary = document.querySelector('.exc-cov-more > summary').getBoundingClientRect().height;
  const text = (sel) => { const e = document.querySelector(sel); const cs = getComputedStyle(e); const bg = over(rgba(getComputedStyle(e.closest('li,section')).backgroundColor), page); return Math.round(ratio(over(rgba(cs.color), bg), bg) * 100) / 100; };
  return { scrollX, width, wide, summary, gap: text('.exc-cov-gaps span:last-child'), warn: text('.exc-cov-warn') };
})()`;
    await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${site.address().port}`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exchange-capcov-'));
    const browser = await h.launch({ tmpDir });
    try {
        for (const width of [390, 1280]) for (const theme of ['dark', 'light']) {
            const p = await h.openPage(browser, await browser.newContext(), { width, height: 900 });
            await p.goto(`${url}/${theme}`, { maxMs: 8000 });
            const r = await p.evaluate(measure);
            assert.strictEqual(r.scrollX, 0, `${width} px ${theme}: no sideways scroll`);
            assert.deepStrictEqual(r.wide, [], `${width} px ${theme}: nothing runs past the edge`);
            assert.ok(r.summary >= 44, `${width} px ${theme}: the fold is a 44 px target (${r.summary})`);
            assert.ok(r.gap >= 4.5 && r.warn >= 4.5, `${width} px ${theme}: text reads at 4.5:1 or more (gap ${r.gap}, notice ${r.warn})`);
            console.log(`console-cap-coverage: ${width} px ${theme}: no sideways scroll, fold ${r.summary} px, text ${r.gap}:1 / ${r.warn}:1`);
        }
    } finally { await browser.close(); site.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); }
})().catch((err) => { console.error(err.stack || err); process.exitCode = 1; });
