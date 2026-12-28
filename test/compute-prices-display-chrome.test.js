'use strict';
// Mount only the public historical price display, using the real layout and
// pinned theme/style assets. No application boot, provider calls or accounts.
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
const due = Date.parse(book.checked_at) + 7 * 24 * 60 * 60 * 1000;
const vps = { id: 'fixture', provider: 'Fixture', kind: 'vps', ram_mb: 128, disk_gb: 1, hourly: .000136,
    per_second: .000136 / 3600, checked_at: book.checked_at, expires_at: due, source: 'https://example.test/' };
const metadata = fs.readFileSync(path.join(__dirname, '..', 'server', 'http', 'pages.js'), 'utf8')
    .match(/r\.get\('\/compute',[\s\S]*?description: '([^']+)'/)[1];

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
        const theme = BUILTIN_THEMES.find(t => t.slug === u.searchParams.get('theme'));
        const all = u.searchParams.get('vps') === '1' ? [vps, ...book.prices] : book.prices;
        const vars = Object.entries(theme.variables).map(([k, v]) => k + ':' + v).join(';');
        const body = raw(computePage({ prices: all, checked_at: book.checked_at, now: due - 1 }));
        const html = renderPage({ config: { baseUrl: 'http://127.0.0.1' }, path: '/compute', title: 'Compute prices',
            description: metadata, body, head: '<style>:root{color-scheme:' + theme.mode + ';' + vars + '}</style>' });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ''));
    });
    try {
        await new Promise(r => server.listen(0, '127.0.0.1', r));
        const base = 'http://127.0.0.1:' + server.address().port;
        chrome = await b.launch({ args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
        for (const width of [390, 1280]) for (const theme of ['paper', 'vibe']) {
            const ctx = await chrome.newContext();
            let page;
            try {
                page = await b.openPage(chrome, ctx, { width, height: 900 });
                for (const vps of [0, 1]) {
                    await page.goto(base + '/compute?theme=' + theme + '&vps=' + vps);
                    const seen = await page.evaluate('(' + function () {
                        const nav = Array.from(document.querySelectorAll('.xc-jump a[href^="#"]')).map(a => {
                            const target = document.querySelector(a.getAttribute('href'));
                            return [a.getAttribute('href'), Boolean(target && target.getBoundingClientRect().height > 0)];
                        });
                        return { nav, hasVps: !!document.querySelector('#vps'),
                            meta: document.querySelector('meta[name="description"]').content,
                            overflow: document.documentElement.scrollWidth - innerWidth };
                    }.toString() + ')()');
                    const label = width + ' ' + theme + ' vps=' + vps;
                    console.log(label + ' ' + JSON.stringify(seen));
                    assert.ok(seen.nav.every(x => x[1]), label + ' no dead jump');
                    assert.equal(seen.hasVps, vps === 1);
                    assert.equal(seen.nav.some(x => x[0] === '#vps'), vps === 1);
                    assert.doesNotMatch(seen.meta, /TierHive|small VPS costs/);
                    assert.ok(seen.overflow <= 1, label + ' fits viewport');
                    const target = vps ? '#vps' : '#cpu';
                    await page.evaluate('document.querySelector(\'.xc-jump a[href="' + target + '"]\').focus();true');
                    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
                    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
                    await b.eventually(async () => assert.equal(await page.evaluate('location.hash'), target, label + ' keyboard jump'));
                }
            } finally { if (page) await page.close(); await ctx.dispose(); }
        }
        console.log('compute-prices-display-chrome: all 8 mounted cases');
    } finally { if (chrome) await chrome.close(); server.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
