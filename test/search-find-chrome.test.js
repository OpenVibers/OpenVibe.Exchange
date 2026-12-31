'use strict';
// Find on the search page, in real Chrome: the search page's own HTML (switch on) with the pinned Shared find box, a stub
// /search/find answering the SDK's fixture, at 390 and 1280 px, Paper (light) and Vibe (dark). No account, no network.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), express = require('express');
const h = require('openvibe-shared/browser-harness'), serve = require('openvibe-shared/serve');
const { BUILTIN_THEMES, deriveTokens } = require('openvibe-shared/builtin-themes');
const { createFindFake } = require('openvibe-sdk/find');
const views = require('../server/views/search');
const { findHead, PATH } = require('../server/http/find');
const ingress = require('./helpers/ingress');

const palette = (theme) => { const t = BUILTIN_THEMES.find((x) => x.id === (theme === 'light' ? 'paper' : 'vibe')); return Object.entries(deriveTokens(t.variables, t.mode)).map(([k, v]) => `${k}:${v}`).join(';'); };
const styles = ['kit.css', 'kit-data.css', 'kit-layout.css', 'room.css'].map((f) => `<link rel="stylesheet" href="${serve.url(f)}">`).join('');
const app = express();
app.use('/shared', serve.handler());
app.use(express.static(path.join(__dirname, '../public')));
let posts = 0, lastPhoto = 0;
// The stub takes the body the checked-in nginx lets through to /search/find, and no more: what the box sends must fit it.
app.post(PATH, express.json({ limit: ingress.bodyCap(PATH) }), async (req, res) => { posts++; lastPhoto = String((req.body.image || {}).data_url || '').length; res.json(await createFindFake().find(req.body)); });
app.get('/search', (req, res) => {
    const theme = req.query.theme === 'light' ? 'light' : 'dark';
    res.send(`<!doctype html><html lang="en" data-theme-mode="${theme}" data-ov-motion="off"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<link rel="stylesheet" href="/css/exchange.css"><link rel="stylesheet" href="/css/platform.css">${findHead({ find: { enabled: true } })}<style>:root{${palette(theme)}}body{margin:0;background:var(--ovk-bg);color:var(--ovk-text)}</style></head><body><main class="ex ov-room ov-base" id="main">${views.searchPage({ find: PATH, engines: [], query: {} })}</main></body></html>`);
});
const measure = `(()=>{const s=document.querySelector('.xs-find'),r=(x)=>x.getBoundingClientRect(),cs=getComputedStyle(s),probe=document.createElement('i');probe.style.background='var(--ovk-panel)';document.body.appendChild(probe);const panel=getComputedStyle(probe).backgroundColor;probe.remove();
const targets=[...s.querySelectorAll('button:not([hidden]),input:not([type=file])')].filter((x)=>x.getClientRects().length).map((x)=>({t:x.textContent||x.type,h:r(x).height,w:r(x).width}));
return {width:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,right:r(s).right,bg:cs.backgroundColor,panel,targets,card:!!s.querySelector('.ovfn-card'),name:(s.querySelector('.ovfn-name')||{}).textContent||''};})()`;

(async () => {
    if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) { console.log('search-find-chrome: skipped'); return; }
    const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }), base = 'http://127.0.0.1:' + server.address().port, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'search-find-'));
    let browser;
    try {
        browser = await h.launch({ tmpDir: tmp, args: ['--no-proxy-server', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
        for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
            const ctx = await browser.newContext(), p = await h.openPage(browser, ctx, { width, height: 900, block: ['https://*'] });
            try {
                await p.goto(`${base}/search?theme=${theme}`, { maxMs: 6000 });
                await h.eventually(async () => assert.ok(await p.evaluate("!!document.querySelector('.xs-find .ovfn-box')"), 'the box mounts on the page'));
                let m = await p.evaluate(measure);
                assert.ok(m.width <= m.client + 1 && m.right <= m.client + 1, `no sideways scroll ${JSON.stringify(m)}`);
                assert.equal(m.bg, m.panel, 'the section is drawn with the theme\'s panel token');
                assert.ok(m.targets.length >= 3);
                for (const t of m.targets) assert.ok(t.h >= 44 && t.w >= 44, `a 44 px target ${JSON.stringify(t)}`);
                const before = posts;
                await p.evaluate("(()=>{const q=document.querySelector('.xs-find .ovfn-q');q.value='sonic timberland boot';const f=q.form;f.requestSubmit();f.requestSubmit();})()");
                await h.eventually(async () => assert.ok((await p.evaluate(measure)).card, 'the answer is drawn'));
                m = await p.evaluate(measure);
                assert.match(m.name, /Timberland/i);
                assert.equal(posts - before, 1, 'two presses send one find');
                assert.ok(m.width <= m.client + 1, `no sideways scroll with the card ${JSON.stringify(m)}`);
                console.log(width, theme, 'targets', m.targets.length, 'card', m.name);
            } finally { await p.close(); await ctx.dispose(); }
        }
        // A photo picked in the box: over 5 MiB is refused there and nothing is sent; 97 KiB goes through the ingress cap to one find.
        {
            const ctx = await browser.newContext(), p = await h.openPage(browser, ctx, { width: 390, height: 900, block: ['https://*'] });
            const pick = (bytes) => `(()=>{const f=document.querySelector('.xs-find input[type=file]'),b=new Uint8Array(${bytes});b[0]=0xff;b[1]=0xd8;b[2]=0xff;const dt=new DataTransfer();dt.items.add(new File([b],'shoe.jpg',{type:'image/jpeg'}));f.files=dt.files;f.dispatchEvent(new Event('change'));})()`;
            const state = "(()=>{const s=document.querySelector('.xs-find');return {fail:(s.querySelector('.ovfn-fail')||{}).textContent||'',picked:!s.querySelector('.ovfn-picked').hidden,wait:!!s.querySelector('.ovfn-wait'),card:!!s.querySelector('.ovfn-card'),out:(s.querySelector('.ovfn-out')||{}).textContent||''};})()";
            try {
                await p.goto(`${base}/search?theme=light`, { maxMs: 6000 });
                await h.eventually(async () => assert.ok(await p.evaluate("!!document.querySelector('.xs-find .ovfn-box')")));
                const before = posts;
                await p.evaluate(pick(5 * 1024 * 1024 + 1));
                await h.eventually(async () => assert.match((await p.evaluate(state)).fail, /5 MB or less/));
                await p.evaluate("document.querySelector('.xs-find .ovfn-q').form.requestSubmit()");
                let m = await p.evaluate(state);
                assert.ok(!m.picked && !m.wait, `a photo over 5 MiB is not sent ${JSON.stringify(m)}`);
                assert.equal(posts, before);
                await p.evaluate(pick(97 * 1024));
                await h.eventually(async () => assert.ok((await p.evaluate(state)).picked, 'the 97 KiB photo is picked'));
                await p.evaluate("(()=>{const q=document.querySelector('.xs-find .ovfn-q');q.value='sonic timberland boot';q.form.requestSubmit();})()");
                await h.eventually(async () => { m = await p.evaluate(state); assert.ok(m.card && !m.wait, `the photo's answer is drawn ${JSON.stringify(m)} posts ${posts - before}`); });
                assert.equal(posts - before, 1, 'a 97 KiB photo is one find');
                assert.ok(lastPhoto > 97 * 1024 * 4 / 3, 'the whole photo reached the endpoint');
                console.log('photo: over 5 MiB refused in the box; 97 KiB reached the endpoint once');
            } finally { await p.close(); await ctx.dispose(); }
        }
        console.log('search-find-chrome: 390/1280 Paper/Vibe, the box mounts, 44 px targets, one find, the card, no sideways scroll, a photo through the ingress cap');
    } finally {
        if (browser) await browser.close();
        await new Promise((r) => server.close(r));
        fs.rmSync(tmp, { recursive: true, force: true });
    }
})().catch((e) => { console.error(e); process.exitCode = 1; });
