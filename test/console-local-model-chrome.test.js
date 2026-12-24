'use strict';
// The console's Local model in real Chrome (plan new 243): at 390 and 1280 px, dark and light, with the sheets the page
// loads (Shared's kit, kit-data, Exchange's exchange.css, platform.css and console-ai.css). No sideways scroll; at 390
// each caller is a card that names its cells; at 1280 the seven columns fit in the table without scrolling it.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const h = require('openvibe-shared/browser-harness');
if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) { console.log('console-local-model-chrome: skipped (no Chrome)'); process.exit(0); }
const { consolePage } = require('../server/views/console');

const shared = path.dirname(require.resolve('openvibe-shared/browser-harness'));
const css = {
    '/kit.css': path.join(shared, 'kit.css'), '/kit-data.css': path.join(shared, 'kit-data.css'),
    '/exchange.css': path.join(__dirname, '..', 'public', 'css', 'exchange.css'), '/platform.css': path.join(__dirname, '..', 'public', 'css', 'platform.css'),
    '/console-ai.css': path.join(__dirname, '..', 'public', 'css', 'console-ai.css'),
};
const caller = (name, calls, budget, used, state) => ({ caller: name, calls, seconds: calls * 21.5, refused: state === 'spent' ? 3 : 0, window_seconds: used, budget_seconds: budget, left_seconds: budget == null ? null : Math.max(0, budget - used), state });
const data = {
    local_model: 'on', budgets: 'on', ledger: 'unwritten', unwritten_seconds: 12.5,
    window: { seconds: 3600, started_at: '2026-12-23T11:00:00.000Z', ends_at: '2026-12-23T12:00:00.000Z' }, other_callers_budget_seconds: 300,
    counted_since: '2026-12-23T08:15:00.000Z', totals: { calls: 1234, seconds: 26531, refused: 3 },
    callers: [caller('deep-dive.research', 612, 1800, 1799.5, 'within'), caller('live', 40, 120, 12, 'within'), caller('person', 500, null, 900, 'no_budget'), caller('search', 82, 600, 600, 'spent')],
};
const body = consolePage({ section: 'local-model', data });
// Light as the site sets it (head-overflow-tags-chrome.test.js): the theme's variables, which Shared's tokens follow.
const LIGHT = '--bg-primary:#ffffff;--bg-secondary:#f4f6fa;--text-primary:#0f172a;--text-secondary:#475569;--text-muted:#64748b;--accent:#2563eb';
const page = (theme) => `<!doctype html><html lang="en"${theme === 'light' ? ' data-theme-mode="light"' : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>t</title>
${Object.keys(css).map((href) => `<link rel="stylesheet" href="${href}">`).join('')}
<style>:root{${theme === 'light' ? LIGHT : ''}}body{background:var(--ovk-bg);color:var(--ovk-text)}</style></head>
<body class="ovk"><main class="ex ov-room ov-base">${body}</main></body></html>`;
const server = http.createServer((req, res) => {
    if (css[req.url]) { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(fs.readFileSync(css[req.url])); }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end(page(req.url === '/light' ? 'light' : 'dark'));
});
const measure = `(() => {
  const x0 = window.scrollX; window.scrollTo(100000, window.scrollY); const scrollX = window.scrollX; window.scrollTo(x0, window.scrollY);
  const wrap = document.querySelector('.exc-lm .ovk-table-wrap');
  const rows = [...document.querySelectorAll('.exc-lm tbody tr')];
  return { scrollX, doc: document.documentElement.scrollWidth, client: document.documentElement.clientWidth,
    wrapScroll: wrap.scrollWidth - wrap.clientWidth, rows: rows.length, rowDisplay: getComputedStyle(rows[0]).display,
    label: getComputedStyle(rows[0].querySelector('td'), '::before').content, bg: getComputedStyle(document.body).backgroundColor,
    text: getComputedStyle(document.querySelector('.exc-lm h2')).color };
})()`;

(async () => {
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const base = `http://127.0.0.1:${server.address().port}`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exchange-local-model-'));
    const browser = await h.launch({ tmpDir });
    const seen = {};
    try {
        for (const theme of ['dark', 'light']) {
            for (const width of [390, 1280]) {
                const p = await h.openPage(browser, await browser.newContext(), { width, height: 900 });
                await p.goto(`${base}/${theme}`, { maxMs: 8000 });
                const r = await p.evaluate(measure);
                const at = `${theme} ${width}px`;
                assert.strictEqual(r.scrollX, 0, `${at}: no sideways scroll (page ${r.doc} px in ${r.client} px)`);
                assert.strictEqual(r.rows, 4, `${at}: a row per caller`);
                if (width === 390) {
                    assert.strictEqual(r.rowDisplay, 'block', `${at}: each caller is a card`);
                    assert.ok(/Calls/.test(r.label), `${at}: a card's cell says its column (${r.label})`);
                } else {
                    assert.strictEqual(r.rowDisplay, 'table-row', `${at}: a real table`);
                    assert.ok(r.wrapScroll <= 0, `${at}: the seven columns fit (${r.wrapScroll} px over)`);
                }
                seen[theme] = r;
                console.log(`console-local-model-chrome: ${at}: no sideways scroll, ${r.rowDisplay} rows`);
            }
        }
        assert.notStrictEqual(seen.dark.bg, seen.light.bg, 'the themes differ (the tokens apply)');
        assert.notStrictEqual(seen.dark.text, seen.light.text, 'the heading follows the theme');
    } finally { await browser.close(); server.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
