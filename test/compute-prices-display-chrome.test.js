'use strict';
// /compute in real Chrome (after #526's display check): the real layout and stylesheets, at 390 and 1280 px, in a
// light and a dark theme. No sideways scroll, every jump lands, the old-row line and tags are visible and readable,
// and the jump links and source links are at least 44 px. The line about old prices is one quiet line (one or two lines
// high at 390 px, 12-29) and is not there at all when no row is old. No app boot, no provider call.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const b = require('openvibe-shared/browser-harness');
if (process.env.OV_SKIP_BROWSER === '1' || !b.findChrome()) {
    console.log('compute-prices-display-chrome: skipped (no Chrome)');
    process.exit(0);
}
const { BUILTIN_THEMES } = require('openvibe-shared/builtin-themes');
const book = require('../server/compute-prices');
const { computePage } = require('../server/views/platform');
const { renderPage } = require('../server/render/layout');
const { raw } = require('../server/render/html');
const pub = path.join(__dirname, '..', 'public', 'css');
const shared = path.dirname(require.resolve('openvibe-shared/package.json'));
const now = Date.parse(book.checked_at) + 3600000;
// The book as it is (no old row), and with Daytona's two rows read on 12-12.
const aged = book.prices.map((p) => (p.cores ? { ...p, checked_at: '2026-12-12T00:00:00Z', expires_at: Date.parse('2026-12-19T00:00:00Z') } : p));

const measure = '(' + function () {
    const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
    const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
    const ratio = (a, c) => { const x = lum(a), y = lum(c); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    // The colour under an element: the first opaque background up the tree, with the translucent ones laid over it.
    const under = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] >= 1) break; }
        return layers.reverse().reduce((acc, c) => over(c, acc), [255, 255, 255]); };
    const read = (el) => { const bg = under(el); return Math.round(ratio(over(rgba(getComputedStyle(el).color), bg), bg) * 100) / 100; };
    const nav = Array.from(document.querySelectorAll('.xc-jump a[href^="#"]')).map((a) => { const t = document.querySelector(a.getAttribute('href')); return [a.getAttribute('href'), Boolean(t && t.getBoundingClientRect().height > 0)]; });
    const small = Array.from(document.querySelectorAll('.xc-jump a, .xc-src')).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && (r.height < 44 || r.width < 44)).length;
    const old = Array.from(document.querySelectorAll('.xc-tag.is-old')).map((t) => ({ text: t.textContent, ratio: read(t), shown: t.getBoundingClientRect().width > 0 }));
    const notice = document.querySelector('.xc-stale');
    const lines = notice ? notice.getBoundingClientRect().height / parseFloat(getComputedStyle(notice).lineHeight) : 0;
    return { nav, small, old, notice: notice ? { text: notice.textContent, ratio: read(notice), lines: Math.round(lines * 100) / 100 } : null, overflow: document.documentElement.scrollWidth - innerWidth };
}.toString() + ')()';

(async () => {
    let chrome;
    const server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        const css = /^\/(css|shared)\/([\w.-]+\.css)$/.exec(u.pathname);
        if (css) {
            try {
                const data = fs.readFileSync(path.join(css[1] === 'css' ? pub : shared, css[2]));
                res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(data);
            } catch { res.writeHead(404); return res.end(); }
        }
        if (u.pathname !== '/compute') { res.writeHead(404); return res.end(); }
        const theme = BUILTIN_THEMES.find((t) => t.slug === u.searchParams.get('theme'));
        const vars = Object.entries(theme.variables).map(([k, v]) => k + ':' + v).join(';');
        const body = raw(computePage({ prices: u.searchParams.get('old') ? aged : book.prices, checked_at: book.checked_at, now }));
        const html = renderPage({ config: { baseUrl: 'http://127.0.0.1' }, path: '/compute', title: 'Compute prices',
            description: 'Compute prices', body, // The theme as the page's own script lays it (scripts are left out here): its variables and the page colour.
            head: '<style>html:root{color-scheme:' + theme.mode + ';' + vars + ';background:var(--bg-primary);color:var(--text-primary)}</style>' });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ''));
    });
    try {
        await new Promise((r) => server.listen(0, '127.0.0.1', r));
        const base = 'http://127.0.0.1:' + server.address().port;
        chrome = await b.launch({ args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
        for (const width of [390, 1280]) for (const theme of ['paper', 'vibe']) for (const withOld of [true, false]) {
            const ctx = await chrome.newContext();
            let page;
            try {
                page = await b.openPage(chrome, ctx, { width, height: 900 });
                await page.goto(base + '/compute?theme=' + theme + (withOld ? '&old=1' : ''));
                const seen = await page.evaluate(measure);
                const label = width + ' ' + theme + (withOld ? ' old rows' : ' no old row');
                console.log(label + ' ' + JSON.stringify({ overflow: seen.overflow, small: seen.small, old: seen.old.map((o) => o.ratio), notice: seen.notice && [seen.notice.ratio, seen.notice.lines] }));
                assert.ok(seen.overflow <= 1, label + ': no sideways scroll');
                assert.ok(seen.nav.length === 4 && seen.nav.every((x) => x[1]), label + ': every jump lands');
                assert.equal(seen.small, 0, label + ': jump and source links are at least 44 px');
                if (!withOld) { assert.equal(seen.notice, null, label + ': no line'); assert.equal(seen.old.length, 0); continue; }
                assert.ok(seen.notice && seen.notice.text === '2 of 14 prices were last read on 12 December; they are marked below.', label + ': the line counts the old rows');
                assert.ok(seen.notice.ratio >= 4.5, label + ': the line reads at ' + seen.notice.ratio + ':1');
                assert.ok(seen.notice.lines >= 0.9 && seen.notice.lines <= 2.1, label + ': the line is ' + seen.notice.lines + ' lines high');
                assert.equal(seen.old.length, 2);
                for (const o of seen.old) {
                    assert.ok(o.shown, label + ': the old-row tag is shown');
                    assert.ok(o.ratio >= 4.5, label + ': "' + o.text + '" reads at ' + o.ratio + ':1, under 4.5:1');
                }
            } finally { if (page) await page.close(); await ctx.dispose(); }
        }
        console.log('compute-prices-display-chrome: 390 and 1280 px, light and dark');
    } finally { if (chrome) await chrome.close(); server.close(); }
})().catch((err) => { console.error(err); process.exitCode = 1; });
