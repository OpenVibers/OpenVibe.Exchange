'use strict';
// Mount the real search renderer and its existing styles in a local, inert document.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const h = require('openvibe-shared/browser-harness');
const { searchPage } = require('../server/views/search');
const shared = path.dirname(require.resolve('openvibe-shared/browser-harness'));
const css = {
    '/kit.css': path.join(shared, 'kit.css'),
    '/exchange.css': path.join(__dirname, '..', 'public/css/exchange.css'),
    '/platform.css': path.join(__dirname, '..', 'public/css/platform.css'),
};
const body = searchPage({ query: { kind: 'web', q: 'lanterns', region: 'jp', language: 'ja' } });
const light = '--bg-primary:#fff;--bg-secondary:#f4f6fa;--text-primary:#0f172a;--text-secondary:#475569;--text-muted:#64748b;--accent:#2563eb';
const page = (theme) => `<!doctype html><html lang="en" data-ov-motion="off"${theme === 'light' ? ' data-theme-mode="light"' : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,">${Object.keys(css).map(href => `<link rel="stylesheet" href="${href}">`).join('')}<style>:root{${theme === 'light' ? light : ''}}body{background:var(--ovk-bg);color:var(--ovk-text)}</style></head><body class="ovk"><main class="ex ov-room ov-base">${body}</main></body></html>`;
const server = http.createServer((req, res) => {
    if (css[req.url]) { res.writeHead(200, { 'content-type':'text/css' }); return res.end(fs.readFileSync(css[req.url])); }
    if (req.url === '/light' || req.url === '/dark') { res.writeHead(200, { 'content-type':'text/html' }); return res.end(page(req.url.slice(1))); }
    res.writeHead(404); res.end();
});
(async () => {
    if (!h.findChrome()) throw new Error('Chrome is required');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exchange-locale-'));
    let browser;
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    try {
        browser = await h.launch({ tmpDir: tmp, args: ['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
        for (const theme of ['light', 'dark']) for (const width of [390, 1280]) {
            const ctx = await browser.newContext(), p = await h.openPage(browser, ctx, { width, height: 900 });
            try {
                await p.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: width < 700 });
                await p.goto('http://127.0.0.1:' + server.address().port + '/' + theme);
                await p.settle();
                const metrics = await p.evaluate(`(() => {
                    const region = document.querySelector('select[name=region]'), language = document.querySelector('select[name=language]');
                    region.scrollIntoView({block:'center'}); region.focus();
                    const box = n => { const r=n.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,value:n.value,label:n.closest('label').innerText.split('\\n')[0]} };
                    return { viewport:document.documentElement.clientWidth, scroll:document.documentElement.scrollWidth, region:box(region), language:box(language), form:[...new FormData(document.querySelector('#xs-form'))].filter(([k])=>['region','language'].includes(k)) };
                })()`);
                assert.equal(metrics.scroll, metrics.viewport, 'no horizontal overflow');
                for (const [box, value, label] of [[metrics.region, 'jp','Region'], [metrics.language,'ja','Language']]) {
                    assert.equal(box.value, value); assert.equal(box.label,label);
                    assert(box.h >= 44 && box.x >= 0 && box.x + box.w <= width + 1, JSON.stringify(box));
                }
                assert.deepEqual(metrics.form, [['region','jp'],['language','ja']]);
                // Both options form a native keyboard path. Their selected values survive without JS.
                for (const type of ['keyDown','keyUp']) await p.send('Input.dispatchKeyEvent',{type,key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
                assert(await p.evaluate("document.activeElement === document.querySelector('select[name=language]')"), 'Tab reaches the next selector');
                if (width === 390) {
                    const point = await p.evaluate(`(() => {const n=document.querySelector('select[name=region]'); n.scrollIntoView({block:'center'}); const r=n.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
                    assert(await p.evaluate(`document.elementFromPoint(${point.x},${point.y}) === document.querySelector('select[name=region]')`), 'native touch target is not covered');
                    await p.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[point]});
                    await p.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
                }
                console.log(`${theme} ${width}: ${metrics.region.h}/${metrics.language.h}px, no overflow, selected form, keyboard${width===390?', native touch target':''}`);
            } finally { await p.close(); await ctx.dispose(); }
        }
    } finally { if (browser) await browser.close(); server.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(err => { console.error(err); process.exitCode=1; });
