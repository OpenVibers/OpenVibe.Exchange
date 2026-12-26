'use strict';
// The colours are right at the first paint (the owner, 12-25: the page flashes when he opens another site). Exchange is
// OpenVibe.AI's human site (ai.openvibe.services 301s its pages here). Real Chrome, the real page from renderPage and
// the real /shared files: a first visit lets theme-loader.js finish and keep what it painted; the second visit holds
// back every outside script, so only what the page's own <head> carries can paint, and it must paint the same --accent
// and --bg-primary. A look carried from another OpenVibe site (?ov_look=) paints on the first visit the same way.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const h = require('openvibe-shared/browser-harness');
const ovServe = require('openvibe-shared/serve');
const { BOOT, KEYS } = require('openvibe-shared/look-boot');
const layout = require('../server/render/layout');

// Where it sits, without a browser: once, before every stylesheet and script file, after the inline ov_theme painter.
{
    const doc = layout.renderPage({ config: { baseUrl: 'https://openvibe.exchange' }, title: 'Models', path: '/', body: '<p>x</p>' });
    const at = doc.indexOf(BOOT);
    assert.ok(at > 0 && doc.split(BOOT).length === 2, 'the head carries look-boot once');
    assert.ok(at < doc.indexOf('</head>') && at < doc.search(/<link[^>]+rel="stylesheet"/) && at < doc.search(/<script[^>]+src=/), 'before every stylesheet and script file');
    assert.ok(at < doc.indexOf('/shared/theme-loader.js'), 'theme-loader.js still loads, after it');
    assert.ok(doc.lastIndexOf("localStorage.getItem('ov_theme')", at) > 0, 'after the inline painter of the bare saved theme');
}
if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) { console.log('look-boot-chrome: skipped (no Chrome)'); process.exit(0); }

const app = express();
app.use('/shared', ovServe.handler());
app.use(express.static(path.join(__dirname, '..', 'public')));
app.get('/blank', (_req, res) => res.type('html').send('<!doctype html><title>blank</title>'));
app.get('/', (req, res) => res.type('html').send(layout.renderPage({ config: { baseUrl: `http://${req.get('host')}` }, title: 'Models', path: '/', body: '<h1>Models</h1><p>Every AI model, one account.</p>' })));

const HELD_BACK = ['*://*/*.js', '*://*/*.js?*'];
const read = `(() => { const cs = getComputedStyle(document.documentElement); return {
  accent: cs.getPropertyValue('--accent').trim(), bg: cs.getPropertyValue('--bg-primary').trim(),
  ground: cs.backgroundColor, loader: typeof window.OpenVibeThemeLoader } })()`;

async function tab(browser, context, { width, light, block }) {
    const p = await h.openPage(browser, context, { width, height: 800, block });
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: light ? 'light' : 'dark' }] });
    return p;
}

// A look as another OpenVibe site's theme-loader.js carries it: its paint record, colours in THEME_KEYS order.
function carried(colours) {
    const k = KEYS.map((key) => colours[key] || '');
    const rec = { v: 1, d: {}, da: 0, t: 'forest', c: 0, ta: 0, p: { k, a: { 'data-theme': 'forest', 'data-theme-mode': 'dark' }, ts: '', u: 0, at: Date.now() } };
    return Buffer.from(JSON.stringify(rec)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

(async () => {
    const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exchange-look-boot-'));
    const browser = await h.launch({ tmpDir });
    try {
        // Visitors: one who has never chosen anything; one whose theme (Midnight) follows the device, on a light device,
        // so the theme kept in ov_theme (Midnight) is not the half painted (Dawn).
        const visitors = [
            { name: 'a first-time visitor', light: false, setup: '' },
            { name: 'Midnight on Auto, light device', light: true, setup: `document.cookie = 'ov_theme_id=midnight;path=/'; localStorage.setItem('ov_display', JSON.stringify({ scheme: 'auto', at: Date.now() }));` },
        ];
        for (const width of [390, 1280]) {
            for (const v of visitors) {
                const context = await browser.newContext();
                const first = await tab(browser, context, { width, light: v.light });
                await first.goto(`${base}/blank`, { maxMs: 8000 });
                if (v.setup) await first.evaluate(v.setup);
                await first.goto(`${base}/`, { maxMs: 10000 });
                const done = await first.evaluate(read);
                await first.close();
                assert.strictEqual(done.loader, 'object', `${v.name}: the first visit ran theme-loader.js`);
                assert.ok(done.accent && done.bg, `${v.name}: the finished page has an --accent and a --bg-primary`);

                const second = await tab(browser, context, { width, light: v.light, block: HELD_BACK });
                await second.goto(`${base}/`, { maxMs: 10000 });
                const early = await second.evaluate(read);
                await second.close();
                assert.strictEqual(early.loader, 'undefined', `${v.name}: the second visit ran no outside script`);
                assert.deepStrictEqual({ accent: early.accent, bg: early.bg }, { accent: done.accent, bg: done.bg },
                    `${width} px, ${v.name}: the second visit's first paint is the finished page's colours`);
                console.log(`look-boot-chrome: ${width} px, ${v.name}: first paint --accent ${early.accent}, --bg-primary ${early.bg}, as the finished page`);
            }
        }

        // Arriving from another OpenVibe site with its look: painted before any outside script, on the first visit here.
        const look = { '--bg-primary': '#0f1a14', '--text-primary': '#e3efe6', '--accent': '#3fae6a' };
        const context = await browser.newContext();
        const p = await tab(browser, context, { width: 390, light: false, block: HELD_BACK });
        // http: Chrome drops an https referrer on the way to this http test server (in production both are https).
        await p.send('Page.navigate', { url: `${base}/?ov_look=${carried(look)}`, referrer: 'http://openvibe.live/' });
        await p.settle({ maxMs: 10000 });
        const got = await p.evaluate(read);
        await p.close();
        assert.deepStrictEqual({ accent: got.accent, bg: got.bg }, { accent: look['--accent'], bg: look['--bg-primary'] }, 'a look carried from openvibe.live paints at once');
        assert.strictEqual(got.ground, 'rgb(15, 26, 20)', 'and the page ground is that look\'s');
        console.log('look-boot-chrome: a look carried from another OpenVibe site paints before any outside script');
    } finally { await browser.close(); server.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
