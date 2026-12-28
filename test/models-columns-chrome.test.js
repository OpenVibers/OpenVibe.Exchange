'use strict';
// Actual models renderer and pinned Shared styles on local synthetic data only.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), express = require('express');
const h = require('openvibe-shared/browser-harness'), serve = require('openvibe-shared/serve');
const { BUILTIN_THEMES, deriveTokens } = require('openvibe-shared/builtin-themes');
const { modelsPage } = require('../server/public-pages'), { render } = require('../server/render/html');
const { catalog, directory } = require('./helpers/models-columns-fixture');
const expected = ['Price in / out', 'Uptime', 'Speed', 'Context', 'Can do', 'Provider'];
const app = express();
app.use('/shared', serve.handler()); app.use(express.static(path.join(__dirname, '../public')));
app.get('/models', async (req, res) => {
    const { theme = 'dark', ...query } = req.query;
    const t = BUILTIN_THEMES.find(x => x.id === (theme === 'light' ? 'paper' : 'vibe'));
    const palette = Object.entries(deriveTokens(t.variables, t.mode)).map(([k,v]) => k + ':' + v).join(';');
    const styles = ['kit.css','kit-data.css','kit-layout.css','room.css','showcase.css','ov-find.css','ov-glyphs.css'].map(f => '<link rel="stylesheet" href="' + serve.url(f) + '">').join('');
    const body = render((await modelsPage({ catalog, directory, query })).body);
    res.set('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self'; connect-src 'self'");
    res.send('<!doctype html><html lang="en" data-theme-mode="' + theme + '" data-ov-motion="off"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + styles + '<link rel="stylesheet" href="/css/exchange.css"><link rel="stylesheet" href="/css/platform.css"><style>:root{' + palette + '}body{margin:0;background:var(--ovk-bg);color:var(--ovk-text)}</style><script src="' + serve.url('ov-glyphs.js') + '" defer></script><script src="' + serve.url('ov-find.js') + '" defer></script></head><body><main class="ex ov-room ov-base" id="main">' + body + '</main></body></html>');
});
const measure = `(() => {
    const rect=n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right}};
    const visible=n=>!!n.getClientRects().length;
    const head=document.querySelector('.xm-column-head'), heads=[...head.querySelectorAll('.xm-column-facts>span')];
    const rows=[...document.querySelectorAll('.xm-callable .xm-row')].map(r => {
        const cells=[...r.querySelectorAll('.xm-facts>div')].map(c=>({...rect(c),label:c.querySelector('dt').textContent,value:c.querySelector('dd').textContent,visible:visible(c),overflow:c.querySelector('dd').scrollWidth>c.querySelector('dd').clientWidth,title:c.querySelector('dd').getAttribute('title')}));
        const link=r.querySelector('.xm-name>a'), provider=r.querySelector('.xm-phone-provider'), maker=r.querySelector('.xm-maker');
        const box=r.getBoundingClientRect(), name=r.querySelector('.xm-name').getBoundingClientRect();
        const badges=[...r.querySelectorAll('.xm-badges>*')].map(b=>{const q=b.getBoundingClientRect();return {text:b.textContent,top:q.top,bottom:q.bottom,left:q.left,right:q.right,visible:visible(b)}});
        return {h:rect(r).h,top:box.top,bottom:box.bottom,nameRight:name.right,badges,cells,link:rect(link),provider:provider.textContent,providerVisible:visible(provider),makerVisible:getComputedStyle(maker).display!=='none',
            actions:[...r.querySelectorAll('.xm-acts>a')].map(rect)};
    });
    return {theme:document.documentElement.dataset.themeMode,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,headerVisible:visible(head),headers:heads.map(n=>({...rect(n),value:n.textContent})),rows,
        form:rect(document.querySelector('.xm-find .ov-find')).h,fold:document.querySelector('.xm-unavailable').open};
})()`;
(async () => {
    if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) { console.log('models-columns-chrome: skipped'); return; }
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'models-columns-')); let browser;
    try {
        browser = await h.launch({ tmpDir: tmp, args: ['--no-proxy-server','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
        for (const width of [390,1280]) for (const theme of ['light','dark']) {
            const context = await browser.newContext(), p = await h.openPage(browser, context, { width, height: 900, block: ['https://*'] });
            try {
                await p.goto('http://127.0.0.1:' + server.address().port + '/models?theme=' + theme);
                await h.eventually(async()=>assert.ok(await p.evaluate("!!document.querySelector('.xm-find .ov-find')")));
                await p.evaluate('document.fonts.ready.then(()=>true)');
                const m = await p.evaluate(measure);
                assert.equal(m.theme, theme); assert.ok(m.overflow <= 1); assert.equal(m.rows.length, 6); assert.equal(m.fold, false); assert.ok(m.form <= 60);
                assert.equal(m.headerVisible, width === 1280);
                assert.deepEqual(m.headers.map(x => x.value), expected);
                for (const r of m.rows) {
                    assert.deepEqual(r.cells.map(x=>x.label),expected);
                    assert.ok(r.link.h >= 44); assert.ok(r.actions.every(a=>a.h>=44 && a.w>=44));
                    if (width === 1280) {
                        assert.equal(r.h, 56, 'every desktop row is exactly 56px');
                        assert.equal(r.providerVisible, false);
                        assert.ok(r.cells.every((c,i)=>c.visible&&Math.abs(c.x-m.headers[i].x)<1&&Math.abs(c.w-m.headers[i].w)<1),'values align with the common heading grid');
                        assert.ok(r.cells.every(c=>!c.overflow||!!c.title),'ellipsised facts retain their full title');
                        // three-badges-stay-in-row: every badge, however many, sits inside its 56px row and its name cell.
                        assert.ok(r.badges.every(b=>b.visible&&b.top>=r.top-0.5&&b.bottom<=r.bottom+0.5),'three-badges-stay-in-row: every badge.bottom <= row.bottom '+JSON.stringify({row:[r.top,r.bottom],badges:r.badges}));
                        assert.ok(r.badges.every(b=>b.right<=r.nameRight+0.5&&b.right<=r.cells[0].x+0.5),'badges stay left of the first fact column');
                        assert.ok(r.badges.every((b,i)=>r.badges.every((c,j)=>i===j||b.bottom<=c.top+0.5||c.bottom<=b.top+0.5||b.right<=c.left+0.5||c.right<=b.left+0.5)),'badges never overlap one another');
                    } else {
                        assert.equal(r.providerVisible, true); assert.equal(r.makerVisible, false);
                        assert.deepEqual(r.cells.map(c=>c.visible),[true,true,true,true,true,false]);
                        assert.ok(Math.abs(r.cells[0].y-r.cells[1].y)<1&&Math.abs(r.cells[0].y-r.cells[2].y)<1&&r.cells[3].y>r.cells[0].y,'three facts per phone row');
                        assert.ok(Math.abs(r.cells[0].x-r.cells[3].x)<1&&Math.abs(r.cells[1].x-r.cells[4].x)<1);
                    }
                }
                const badgeTexts = m.rows.map(r=>r.badges.map(b=>b.text.trim()));
                assert.ok(badgeTexts.some(t=>t.length===3&&['Free paused','18+','Fixed price'].every(x=>t.includes(x))),'the three-badge row is rendered with its full text');
                assert.ok(badgeTexts.some(t=>t.length===4),'the four-badge row is rendered');
                console.log(width,theme,'row heights',m.rows.map(r=>r.h),'bar',m.form,'header',m.headerVisible,'overflow',m.overflow,'providers',m.rows.map(r=>r.provider));
                if (process.env.OV_MODELS_COLUMNS_SHOTS && ((width===390&&theme==='dark')||(width===1280&&theme==='light'))) {
                    fs.mkdirSync(process.env.OV_MODELS_COLUMNS_SHOTS, { recursive:true });
                    const shot = await p.send('Page.captureScreenshot',{format:'jpeg',quality:88});
                    fs.writeFileSync(path.join(process.env.OV_MODELS_COLUMNS_SHOTS,'models-columns-'+width+'-'+theme+'.jpg'),Buffer.from(shot.data,'base64'));
                }
            } finally { await p.close(); await context.dispose(); }
        }
        console.log('models-columns-chrome: fixed 56px columns, up to four badges inside the row, phone 3-column facts, 44px actions, Paper/Vibe, no overflow');
    } finally { if(browser) await browser.close(); await new Promise(r=>server.close(r)); fs.rmSync(tmp,{recursive:true,force:true}); }
})().catch(e=>{console.error(e);process.exitCode=1});
