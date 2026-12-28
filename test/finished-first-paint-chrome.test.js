'use strict';
// Real static document, installed Shared built-in themes and local CSS only; no app or provider.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { SHARED, EXCHANGE_LINKS, COMPARE_LINKS, publicPage } = require('./helpers/finished-first-paint');
const { BUILTIN_THEMES } = require('openvibe-shared/builtin-themes');
const h = require('openvibe-shared/browser-harness');
if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) {
    console.log('finished-first-paint-chrome: skipped (no Chrome)'); process.exit(0);
}
const pub = path.resolve(__dirname, '..', 'public');
const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost'), p = u.pathname;
    const match = /^\/(shared|css|assets)\/([a-zA-Z0-9_./-]+\.(?:css|woff2|svg))$/.exec(p);
    if (match) {
        const dir = match[1] === 'shared' ? SHARED : path.join(pub, match[1]), file = path.resolve(dir,match[2]);
        if (file.startsWith(dir + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
            res.writeHead(200, { 'content-type': file.endsWith('.css') ? 'text/css' : file.endsWith('.woff2') ? 'font/woff2' : 'image/svg+xml' });
            return res.end(fs.readFileSync(file));
        }
    }
    if (!['/models','/rankings','/compare'].includes(p)) { res.writeHead(404); return res.end(); }
    const theme = BUILTIN_THEMES.find(t => t.slug === u.searchParams.get('theme'));
    const vars = Object.entries(theme.variables).map(([k,v])=>k+':'+v).join(';');
    const viewer = u.searchParams.get('as') || undefined;
    const html = publicPage(p,p === '/compare',viewer).replace('<html ', '<html data-theme="' + theme.slug + '" data-theme-mode="' + theme.mode + '" ')
        .replace('</head>', '<style>:root{color-scheme:' + theme.mode + ';' + vars + '}</style></head>');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; script-src 'none'; connect-src 'none'" });
    res.end(html);
});
const inspect = `(() => {
    const mount = document.querySelector('#navbar-mount'), nav = mount.querySelector('nav[data-ov-hydrate]');
    const fallback = mount.querySelector('noscript nav');
    const box = el => { const r = el?.getBoundingClientRect(); return r ? { w:r.width,h:r.height,x:r.x,right:r.right,top:r.top,bottom:r.bottom } : {w:0,h:0,x:0,right:0,top:0,bottom:0}; };
    const brand=nav?.querySelector('.openvibe-navbar-brand'), name=brand?.querySelector('.name');
    const burger=nav?.querySelector('#openvibe-burger'), sign=nav?.querySelector('#openvibe-login-btn');
    const fallbackLinks=[...(fallback?.querySelectorAll('a')||[])].filter(a=>box(a).h>0).map(a=>a.getAttribute('href'));
    return { mount:box(mount), nav:box(nav), burger:box(burger), sign:box(sign), brand:box(brand),
        name:box(name), brandName:name?.textContent, nameScroll:name?.scrollWidth, mark:box(nav?.querySelector('.ov-mark svg')),
        icon:box(document.querySelector('#fixture-main svg')), main:box(document.querySelector('#main')),
        active:[...new Set([...(nav?.querySelectorAll('a.active')||[])].map(a=>a.getAttribute('href')))],
        visibleActive:[...(nav?.querySelectorAll('a.active')||[])].filter(a=>{const r=box(a);return r.w>0 && r.x>=0 && r.right<=innerWidth}).map(a=>a.getAttribute('href')),
        fallback:box(fallback), fallbackLinks, theme:document.documentElement.dataset.theme, width:innerWidth, scroll:document.documentElement.scrollWidth };
})()`;
(async () => {
    const tmpDir=fs.mkdtempSync(path.join(os.tmpdir(),'exchange-first-paint-')); let browser;
    try {
        await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
        const base='http://127.0.0.1:'+server.address().port;
        browser=await h.launch({tmpDir,args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server']});
        for (const route of ['/models','/rankings','/compare']) for (const width of [390,1280,1600]) for (const theme of ['vibe','paper']) for (const js of [true,false]) {
            const context=await browser.newContext();
            const p=await h.openPage(browser,context,{width,height:844,js});
            await p.goto(base+route+'?theme='+theme,{maxMs:7000});
            const m=await p.evaluate(inspect);
            const label=route+' '+width+' '+theme+' '+(js?'first paint':'no JS')+': '+JSON.stringify(m);
            // Print actual geometry before the assertion, so the failing edge is visible.
            console.log('finished-first-paint-chrome: '+label);
            assert.equal(m.width,width,label);
            assert.equal(m.theme,theme,label);
            assert.ok(m.scroll<=width+1 && m.icon.w>0 && m.icon.h>0,label);
            if(js) {
                assert.ok(m.nav.h>=51 && m.nav.h<=53 && m.mark.w>0 && m.burger.w>0 && m.sign.w>=44,label);
                assert.ok(m.brand.right<=m.burger.x && m.name.right<=m.brand.right && m.nameScroll<=m.name.w+1,label);
                assert.ok(m.burger.right<=width && m.sign.right<=width,label);
                assert.deepEqual(m.active,[route],label);
                if(width>=1280) assert.ok(m.visibleActive.includes(route),label);
                assert.equal(m.fallback.h,0,label);
                if(width===390) assert.ok(m.burger.h>=44 && m.burger.w>=44,label);
                // The ordinary fit marker may return all optional links to a wide toolbar.
                if(width===1600 && route!=='/compare') {
                    const fitted=await p.evaluate(`(() => {
                        const links=document.querySelector('.openvibe-navbar-links'), more=links.querySelector('.ovnav-dd');
                        more.classList.add('ovnav-out');
                        return { more:more.getBoundingClientRect().width,
                          inline:[...links.querySelectorAll('.ovnav-mi a')].map(a=>a.getBoundingClientRect().width),
                          signRight:document.querySelector('#openvibe-login-btn').getBoundingClientRect().right };
                    })()`);
                    assert.equal(fitted.more,0,label);
                    assert.equal(fitted.inline.length,3,label);
                    assert.ok(fitted.inline.every(w=>w>0) && fitted.signRight<=width,label);
                }
            }else {
                assert.equal(m.nav.h,0,label);
                assert.ok(m.fallback.bottom<=m.main.top+1 && m.fallback.h>0,label);
                assert.ok((route==='/compare'?COMPARE_LINKS:EXCHANGE_LINKS).every(x=>m.fallbackLinks.includes(x)),label);
            }
            await context.dispose();
        }
        // No fitter runs here (script-src 'none'): as when Shared's script fails to load. One copy of the optional
        // links must still be reachable in the bar: inline where they all fit, More where they do not.
        const optional = ['/rankings','/code','/decisions'];
        for (const [viewer, inlineFrom] of [['visitor',1460],['member',1600],['owner',1730]]) for (const width of [1440,1460,1600,1730,1920]) {
            const context=await browser.newContext();
            const p=await h.openPage(browser,context,{width,height:844,js:true});
            await p.goto(base+'/models?theme=vibe'+(viewer==='visitor'?'':'&as='+viewer),{maxMs:7000});
            const read=`(() => {
                const nav=document.querySelector('nav[data-ov-hydrate]'), links=nav.querySelector('.openvibe-navbar-links');
                const seen=el=>{const r=el.getBoundingClientRect();return r.width>0 && r.x>=0 && r.right<=innerWidth;};
                const right=nav.querySelector('#openvibe-login-btn,.openvibe-navbar-avatar');
                return { more:seen(links.querySelector('[data-link-id="ovnav-more"]')),
                    inline:[...links.querySelectorAll(':scope > .ovnav-mi > a')].filter(seen).map(a=>a.getAttribute('href')),
                    own:[...links.querySelectorAll(':scope > a')].filter(seen).map(a=>a.getAttribute('href')),
                    right:right.getBoundingClientRect().right, scroll:nav.scrollWidth, client:nav.clientWidth };
            })()`;
            const m=await p.evaluate(read);
            const label='no fitter /models '+viewer+' '+width+': '+JSON.stringify(m);
            console.log('finished-first-paint-chrome: '+label);
            assert.ok(m.right<=width && m.scroll<=m.client+1,label);
            assert.equal(m.own.includes('/dashboard'),viewer!=='visitor',label);
            assert.equal(m.own.includes('/console'),viewer==='owner',label);
            if(width>=inlineFrom) { assert.equal(m.more,false,label); assert.deepEqual(m.inline,optional,label); }
            else { assert.equal(m.more,true,label); assert.deepEqual(m.inline,[],label); }
            // The fitter's marker still wins: More chosen with the inline links out, at any width.
            const chosen=await p.evaluate(`(() => { document.querySelectorAll('.openvibe-navbar-links > .ovnav-mi').forEach(k=>k.classList.add('ovnav-out')); return ${read}; })()`);
            assert.equal(chosen.more,true,label+' fitter chose More '+JSON.stringify(chosen));
            assert.deepEqual(chosen.inline,[],label);
            await context.dispose();
        }
    } finally {
        if(browser) await browser.close();
        await new Promise(resolve=>server.close(resolve));
        fs.rmSync(tmpDir,{recursive:true,force:true});
    }
})().catch(e=>{console.error(e);process.exitCode=1;});
