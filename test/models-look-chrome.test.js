'use strict';
// Real Chromium, loopback-only synthetic catalogue. Exact /models renderer and the styles it loads, without live scripts or requests.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), os = require('node:os'), zlib = require('node:zlib');
const h = require('openvibe-shared/browser-harness');
const { modelsPage } = require('../server/public-pages');
const { render } = require('../server/render/html');
const { createFakeAi } = require('./helpers/ai');
const shared = path.dirname(require.resolve('openvibe-shared'));
const publicDir = path.join(__dirname, '..', 'public');
const styles = ['kit.css','kit-data.css','kit-layout.css','room.css','showcase.css'].map(f=>[f,path.join(shared,f)]).concat(['exchange.css','platform.css'].map(f=>[f,path.join(publicDir,'css',f)]));
const names = ['Parasail','No Quote','Google','Azure','Boreal','Cedar','Dawn','Elm','Fable','Grove','Halo','Iris','Juniper','Kite','Lumen','Maple','Nova','Orchid','Pine','Quartz','Reed','Spruce','Tern','Umber','Vale','Willow','Xenon','Yarrow','Zenith'];
const models = Array.from({length:1218}, (_,i)=>{
    const name = i<60 && i<584 ? 'Parasail' : names[1+(i% (names.length-1))];
    const provider = name.toLowerCase().replace(/ /g,'-'), status = i<584?'available':i<784?'preview':i<1000?'spotted':'retired';
    const model = `fixture-${i}`, priced = name!=='No Quote' && i%5!==0;
    return {id:`${provider}/${model}`,model,provider,provider_name:name,name:i===0?'An exceptionally long synthetic model name that may wrap to a second line and must never silently disappear on a narrow device':`${name} fixture ${i}`,status,routing_enabled:status==='available',context_window:131072,modalities:i%3===0?['text','image']:['text'],capabilities:{tools:i%3===0,coder:i%4===0},price:priced?{input_per_million:i%7===0?0:.25,output_per_million:i%7===0?0:.75}:{}};
});
const catalog=createFakeAi().catalogData;
const { BUILTIN_THEMES, deriveTokens } = require('openvibe-shared/builtin-themes');
const palette=mode=>{const t=BUILTIN_THEMES.find(x=>x.id===(mode==='light'?'paper':'vibe'));return Object.entries(deriveTokens(t.variables,t.mode)).map(([k,v])=>`${k}:${v}`).join(';');};
const baseline=process.env.OV_MODELS_BASELINE==='1';
const css = Object.fromEntries(styles.map(([f,p])=>['/'+f,fs.readFileSync(p)]));
async function body(query={}){return render((await modelsPage({catalog,directory:{models},query})).body);}
const server=http.createServer(async(req,res)=>{
    const u=new URL(req.url,'http://127.0.0.1');if(css[u.pathname]){res.writeHead(200,{'Content-Type':'text/css'});return res.end(css[u.pathname]);}
    if(u.pathname!=='/models'){res.writeHead(404);return res.end();}
    const query=Object.fromEntries(u.searchParams);const theme=query.theme;delete query.theme;
    const html=await body(query);
    res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'none'"});
    res.end(`<!doctype html><html lang="en" data-ov-motion="off"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Models fixture</title>${styles.map(([f])=>`<link rel="stylesheet" href="/${f}">`).join('')}<style>:root{${palette(theme)}}body{margin:0;background:var(--ovk-bg);color:var(--ovk-text)}</style></head><body><main class="ex ov-room ov-base" id="main">${html}</main></body></html>`);
});
const measure=`(() => {
    const r=e=>{const q=e.getBoundingClientRect();return {x:q.x,y:q.y,w:q.width,h:q.height,right:q.right,bottom:q.bottom}};
    const cs=e=>getComputedStyle(e), border=e=>['top','right','bottom','left'].map(k=>parseFloat(cs(e).getPropertyValue('border-'+k+'-width'))).reduce((a,b)=>a+b,0);
    const groups=document.querySelector('.xr-groups'),cards=[...groups.querySelectorAll('.xr-group')],steps=document.querySelector('.xpr-steps,.xpr-path .xpr-list'),first=cards[0],summary=first.querySelector('summary');
    const active=document.querySelector('.xr-tab[aria-current]');const q=r(groups), children=[...steps.children].map(r), visible=cards.filter(x=>x.hasAttribute('open'));
    return {client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,group:r(groups),page:r(document.querySelector('.xm-page')),outerBorder:border(groups),outerBg:cs(groups).backgroundColor,stepBorder:border(steps),stepWidth:r(steps).w,steps:children,stepCols:new Set(children.map(x=>Math.round(x.x))).size,first:summary.textContent,summary:r(summary),target:r(summary).h,cards:cards.length,cols:new Set(cards.slice(0,6).map(x=>Math.round(r(x).x))).size,active:active?.textContent,counts:[...document.querySelectorAll('.xr-tab')].map(x=>x.textContent),open:visible.length,paint:(performance.getEntriesByType('paint').find(x=>x.name==='first-contentful-paint')||{}).startTime||null};
})()`;
const contrast=`(() => {const c=document.createElement('canvas');c.width=c.height=1;const x=c.getContext('2d');const rgb=v=>{x.clearRect(0,0,1,1);x.fillStyle='#000';x.fillStyle=v;x.fillRect(0,0,1,1);const d=x.getImageData(0,0,1,1).data;return [d[0],d[1],d[2],d[3]/255]};const over=(a,b)=>[...a.slice(0,3).map((v,i)=>v*a[3]+b[i]*(1-a[3])),1];const lum=a=>a.slice(0,3).reduce((n,v,i)=>{v/=255;return n+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4)},0);return ['.xr-free','.xr-prov-note','.xr-use','.xpr-safe','.xpr-go','.xpr-explain>summary'].map(sel=>{const e=document.querySelector(sel);if(!e)return [sel,null];const ancestors=[];for(let p=e;p;p=p.parentElement)ancestors.push(rgb(getComputedStyle(p).backgroundColor));const bg=ancestors.reverse().reduce((b,a)=>over(a,b),[255,255,255,1]),fg=over(rgb(getComputedStyle(e).color),bg),a=lum(fg),b=lum(bg);return [sel,(Math.max(a,b)+.05)/(Math.min(a,b)+.05)]})})()`;
const opened=`(() => {const d=[...document.querySelectorAll('.xr-group')].find(x=>x.querySelector('summary').textContent.includes('Parasail'));const list=d.querySelector('.xr-list'),li=list.querySelector('.xr-row'),use=li.querySelector('.xr-use'),n=li.querySelector('.xr-model>b'),id=li.querySelector('.xr-model>small'),r=e=>{const q=e?.getBoundingClientRect();return q?{x:q.x,w:q.width,h:q.height,right:q.right,y:q.y}:null};return {open:d.open,card:r(d),list:r(list),row:r(li),rowCap:getComputedStyle(li).maxInlineSize,use:r(use),name:r(n),id:r(id),clamp:n?getComputedStyle(n).webkitLineClamp:null,mark:r(d.querySelector('.xr-mark')),allUnpriced:[...document.querySelectorAll('.xr-group')].find(x=>x.querySelector('summary').textContent.includes('No Quote'))?.textContent.match(/Not priced/g)?.length||0,details:document.querySelector('.xpr-step details')!==null,stepUse:r(document.querySelector('.xpr-go'))};})()`;
async function shot(p,name){if(process.env.OV_MODELS_SHOTS){fs.mkdirSync(process.env.OV_MODELS_SHOTS,{recursive:true});const s=await p.send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(process.env.OV_MODELS_SHOTS,name+'.png'),Buffer.from(s.data,'base64'));}}
(async()=>{
    const raw=Buffer.from(await body());const br=zlib.brotliCompressSync(raw).length;console.log(`models fixture: ${raw.length} bytes, ${br} br`);
    if(!baseline){assert.ok(raw.length<=329843,'default models document exceeds exact old-fixture bytes');assert.ok(br<=9350,'default models document exceeds exact old-fixture Brotli bytes');}
    if(process.env.OV_SKIP_BROWSER==='1'||!h.findChrome()){console.log('models-look-chrome: skipped (no Chrome)');return;}
    await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
    const tmpDir=fs.mkdtempSync(path.join(os.tmpdir(),'exchange-models-'));const browser=await h.launch({tmpDir,args:['--no-proxy-server','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
    try{for(const theme of ['dark','light']) for(const width of [320,390,768,1280,1604,1900]){
        const ctx=await browser.newContext();const p=await h.openPage(browser,ctx,{width,height:900});await p.goto(`${base}/models?theme=${theme}`,{maxMs:8000});
        const a=await p.evaluate(measure);await p.evaluate(`(() => {document.querySelector('.xpr-path').scrollIntoView({block:'start'});return true})()`);if(width===390||width===1604)await shot(p,`${baseline?'before':'after'}-steps-${width}-${theme}`);
        await p.evaluate(`(() => {const s=[...document.querySelectorAll('.xr-group>summary')].find(x=>x.textContent.includes('Parasail'));s.scrollIntoView({block:'start'});s.focus({preventScroll:true});return true})()`);await p.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});await new Promise(r=>setTimeout(r,120));
        // On the old page the fixture starts collapsed; the desired native summary still responds to the keyboard.
        const o=await p.evaluate(opened);if(width===390||width===1604)await shot(p,`${baseline?'before':'after'}-maker-${width}-${theme}`);
        console.log(`${width} ${theme} page${a.page.w}/scroll${a.scroll}, steps${a.stepCols} ${a.steps[0]?.w}/${a.stepWidth}, group${a.group.w}/border${a.outerBorder}, summary${a.target}, row${o.row?.w}/${o.list?.w} cap${o.rowCap}, FCP ${a.paint}`);
        if(!baseline){
            assert.ok(a.scroll<=a.client+1,`${width} ${theme}: horizontal page scroll`);assert.equal(a.outerBorder,0);assert.equal(a.outerBg,'rgba(0, 0, 0, 0)');assert.equal(a.stepBorder,0);assert.equal(a.cards,names.length);assert.ok(a.active.startsWith('Available'));assert.deepEqual(a.counts,['All1218','Available584','Preview200','Spotted216','Retired218']);assert.ok(a.first.includes('Parasail'));assert.ok(a.target>=56);assert.equal(a.cols,width>=900?2:1);assert.equal(a.stepCols,width>=1100?4:width>=600?2:1);assert.ok(o.open);assert.ok(o.row&&Math.abs(o.row.w-o.list.w)<=2,`row ${o.row?.w}, list ${o.list?.w}`);assert.equal(o.rowCap,'none');assert.ok(o.use&&o.use.h>=44&&o.use.w>=44&&o.list.right-o.use.right<18);assert.ok(o.name&&o.id);assert.equal(o.clamp,'2');assert.equal(o.mark?.w,32);assert.equal(o.allUnpriced,1);assert.ok(o.details);const accessible=await p.evaluate(`(() => {const a=document.querySelector('.xr-group[open] .xr-caps'),label=a&&document.getElementById(a.getAttribute('aria-labelledby'));const s=document.querySelector('.xr-group[open]>summary');const hit=[...document.querySelectorAll('.xr-jump a')].every(x=>!!document.getElementById(x.hash.slice(1)));const targets=[...document.querySelectorAll('.xpr-go,.xpr-explain>summary,.xr-tab[href],.xr-jump>a,.xr-group[open] .xr-row>a')].every(x=>x.getBoundingClientRect().height>=44);return {label:label?.textContent,drawn:a?.getBBox().width>0,hit,targets,motion:getComputedStyle(s,'::after').transitionDuration};})()`);assert.ok(accessible.label&&accessible.drawn&&accessible.hit&&accessible.targets);assert.equal(accessible.motion,'0s');const ratios=await p.evaluate(contrast);for(const [name,ratio]of ratios)assert.ok(ratio>=4.5,`${width} ${theme}: ${name} contrast ${ratio}`);if(width>=1604)assert.ok(a.page.w>=1260&&a.page.w<=1280);
            await p.evaluate(`(() => {const s=document.querySelector('.xpr-step details summary');s.scrollIntoView({block:'center'});s.focus();return true})()`);await p.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});await new Promise(r=>setTimeout(r,120));assert.ok(await p.evaluate(`document.querySelector('.xpr-step details').open`),'How it works keyboard disclosure');
            const click=await p.evaluate(`(() => {const card=document.querySelector('.xpr-step');card.scrollIntoView({block:'center'});const r=card.getBoundingClientRect(),x=r.left+5,y=r.top+5;return !!document.elementFromPoint(x,y)?.closest('.xpr-go')})()`);assert.ok(click,'the unused part of each step card is its link');
        }
        await p.close();await ctx.close?.();
    }}finally{await browser.close();server.close();fs.rmSync(tmpDir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1)});
