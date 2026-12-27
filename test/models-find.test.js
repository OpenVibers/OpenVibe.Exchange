'use strict';
const assert=require('node:assert/strict');
const {modelsPage}=require('../server/public-pages');
const {render}=require('../server/render/html');
// Each offer carries the access AI sends (server/offer-rights.js: an offer without one is not sold here).
const offer=(provider,provider_name,inPrice,out,speed,extra={})=>({provider,provider_name,status:'up',access:'AUTHORIZED_WHOLESALE',price:{in:inPrice,out},speed:{p50_ms:speed},...extra});
const row=(slug,name,context,offers,capabilities={},extra={})=>({slug,name,context,family:'Fixture',type:'chat',offers,capabilities,...extra});
const catalog={models:[
 row('fixture/alpha','Alpha',131072,[offer('Acme','Acme',.25,.5,400),offer('Other','Other',.1,.1,200)],{vision:true,tools:true},{open_weights:true}),
 row('fixture/beta','Beta',32768,[offer('ACME','ACME',0,0,900)],{vision:true}),
 row('fixture/gamma','Gamma',1000000,[offer('Beta','Beta',1,1,100)],{tools:true}),
 row('fixture/unknown','Unknown price',null,[offer('Beta','Beta',null,null,null)]),
 row('fixture/dead','Dead route',128000,[offer('Acme','Acme',0,0,1,{status:'down'})],{tools:true}),
]};
const directory={models:[{id:'fixture/alpha',name:'Alpha twin',provider:'acme',status:'available',routing_enabled:true},
 {id:'fixture/pending',name:'Pending model',provider:'acme',provider_name:'Acme',status:'preview',context_window:256000,price:{output_per_million:.25},modalities:['vision']},
 {id:'fixture/retired',name:'Retired model',provider:'ACME',provider_name:'ACME',status:'retired',price:{}},
 {id:'fixture/registry',name:'Registry only',provider:'beta',provider_name:'Beta',status:'available',routing_enabled:true,price:{}}]};
const body=async(query={})=>render((await modelsPage({catalog,directory,query})).body);
(async()=>{
 const html=await body();
 assert.match(html,/class="ov-find-native"/,'the real GET page uses Shared Find, not the old composer'); // fails on original main
 assert.match(html,/method="get" action="\/models"/);assert.doesNotMatch(html,/class="ovt-composer|aria-label="Model filters"|class="xr-tabs"/);
 assert.match(html,/Callable now <span>4<\/span>/);assert.match(html,/<details class="xm-unavailable" id="directory-more"><summary>Unavailable to call now <span>4<\/span>/);
 assert.ok(html.indexOf('Alpha')<html.indexOf('Unavailable to call now'));assert.doesNotMatch(html,/Alpha twin/);
 const {selection,Find}=require('../server/models-find');
 const pick=q=>selection(catalog,directory,q), ids=q=>pick(q).up.map(m=>m.slug);
 const p=pick({});const provider=p.spec.fields.find(f=>f.id==='provider');assert.equal(provider.options.filter(o=>o.value==='acme').length,1);assert.equal(provider.options.find(o=>o.value==='acme').label,'Acme');
 assert.deepEqual(ids({provider:['AcMe','Beta'],capability:['vision','tools'],context:'128k',max_price:'.6'}),['fixture/alpha']);
 assert.deepEqual(ids({provider:'ACME',max_price:'.2'}),['fixture/beta'],'no alternate provider can stand in');
 assert.deepEqual(ids({provider:'other',max_price:'.2'}),['fixture/alpha']);
 const inline=pick({q:'fast under 0.5',sort:'speed'}); assert.ok([...inline.searchMeta.values()].every(m=>m.price?.out<=.5),'a speed sort never substitutes an over-limit offer from the same model');
 assert.deepEqual(ids({provider:'no-such-provider'}),[]);assert.deepEqual(ids({max_price:'0'}),['fixture/beta']);
 assert.deepEqual(ids({capability:'open_weights'}),['fixture/alpha']);assert.deepEqual(ids({weights:'open'}),['fixture/alpha']);
 assert.deepEqual(ids({max_speed_ms:'500',sort:'speed'}),['fixture/gamma','fixture/alpha']);
 assert.deepEqual(ids({sort:'price'}),['fixture/beta','fixture/alpha','fixture/gamma','fixture/unknown']);
 assert.deepEqual(ids({sort:'context'}),['fixture/gamma','fixture/alpha','fixture/beta','fixture/unknown']);
 assert.deepEqual(ids({sort:'name'}),['fixture/alpha','fixture/beta','fixture/gamma','fixture/unknown']);
 assert.deepEqual(pick({status:'available'}).down,[]);assert.deepEqual(pick({status:'retired'}).down.map(m=>m.id),['fixture/retired']);
 assert.equal(pick({status:'unavailable'}).up.length,0);assert.equal(pick({status:'unavailable'}).down.length,4);
 const q={q:'Alpha',provider:['ACME','Other'],context:'128k',capability:['vision','tools','open_weights'],max_price:'.6',max_speed_ms:'500',status:'available',sort:'speed'};
 const s=pick(q);assert.equal(s.count,1);const encoded=Find.write(s.spec,s.values).toString();assert.deepEqual(pick(Object.fromEntries(new URLSearchParams(encoded))).values,s.values);
 const native=await body(q);assert.match(native,/name="q" value="Alpha"/);assert.match(native,/value="acme" selected>Acme/);assert.match(native,/value="vision" selected>Vision/);assert.match(native,/value="speed" selected>Fastest/);assert.match(native,/value="available" selected>Callable now/);
 assert.match(native,/Price in \/ out<\/dt><dd[^>]*>\$0\.1 \/ \$0\.1<\/dd>/,'fastest qualifying offer is the displayed quote');
 assert.doesNotMatch(native,/Dead route|Pending model|Retired model/);
 const large={models:Array.from({length:104},(_,i)=>({id:'fixture/p'+i,name:'Offline fixture '+i,provider:'acme',status:'preview'}))};const preview=render((await modelsPage({catalog:{models:[]},directory:large})).body);assert.match(preview,/Unavailable to call now <span>104<\/span>/);assert.match(preview,/See all 104 unavailable models/);assert.equal((preview.match(/class="xr-row/g)||[]).length,100);const all=render((await modelsPage({catalog:{models:[]},directory:large,query:{status:'unavailable',sort:'name'}})).body);assert.equal((all.match(/class="xr-row/g)||[]).length,104);assert.doesNotMatch(all,/See all 104/);
 await assert.rejects(()=>body({max_price:'-1'}),/Invalid|between/);await assert.rejects(()=>body({capability:'<script>'}),/Invalid/);
 // selected-offer-measured-uptime: the row's uptime is the shown offer's own measurement, and unknown is left out.
 const upCat={models:[row('fixture/up','Uptime fixture',131072,[offer('Cheap','Cheap',.2,.5,300,{uptime:.98}),offer('Slow','Slow',.2,.9,800,{uptime:.55})]),row('fixture/nouptime','No uptime fixture',131072,[offer('Cheap','Cheap',.2,.5,300)])]};
 const rowOf=(html,name)=>{const at=html.indexOf('>'+name+'</a>');assert.ok(at>0,name+' is listed');return html.slice(at,html.indexOf('</li>',at));};
 const upPage=async q=>render((await modelsPage({catalog:upCat,directory:{models:[]},query:q})).body);
 const def=await upPage({});assert.match(rowOf(def,'Uptime fixture'),/Uptime<\/dt><dd[^>]*>98%<\/dd>/,'default page keeps the cheapest offer\'s uptime');
 const slow=await upPage({provider:'slow'});assert.match(rowOf(slow,'Uptime fixture'),/Uptime<\/dt><dd[^>]*>55%<\/dd>/,'a filtered row shows the selected offer\'s uptime, not the default offer\'s');assert.doesNotMatch(rowOf(slow,'Uptime fixture'),/98%/);
 assert.match(rowOf(def,'No uptime fixture'),/Uptime<\/dt><dd class="xm-unknown"[^>]*>–<\/dd>/,'an unmeasured uptime is a quiet dash, never borrowed');
 // provider-spelling-order: a supplied display spelling wins over an id-only fallback in both orders.
 const bare={provider:'claude',status:'up',access:'AUTHORIZED_WHOLESALE',price:{in:1,out:1}},named={provider:'claude',provider_name:'Claude',status:'up',access:'AUTHORIZED_WHOLESALE',price:{in:2,out:2}};
 for(const offers of [[bare,named],[named,bare]]){const sp=selection({models:[row('fixture/c','C fixture',null,offers)]},{models:[]},{});
  assert.deepEqual(sp.spec.fields[0].options.filter(o=>o.value==='claude'),[{value:'claude',label:'Claude'}],'one option, spelled Claude');
  assert.equal(sp.searchMeta.get('fixture/c').provider,'Claude','the row says Claude');}
 // The opposite single-provider case: an id spelled "Claude" yields to a supplied lowercase spelling, either order.
 const capId={provider:'Claude',status:'up',access:'AUTHORIZED_WHOLESALE',price:{in:1,out:1}},lowName={provider:'claude',provider_name:'claude',status:'up',access:'AUTHORIZED_WHOLESALE',price:{in:2,out:2}};
 for(const offers of [[capId,lowName],[lowName,capId]])assert.deepEqual(selection({models:[row('fixture/c','C fixture',null,offers)]},{models:[]},{}).spec.fields[0].options,[{value:'claude',label:'claude'}]);
 assert.deepEqual(selection({models:[row('fixture/c','C fixture',null,[bare])]},{models:[]},{}).spec.fields[0].options,[{value:'claude',label:'claude'}],'an id alone is still listed');
 // The registry's twin: the provider option and the unavailable fold both use the supplied spelling in either order.
 const regBare={id:'fixture/r1',name:'R1 fixture',provider:'claude',status:'preview',price:{}},regNamed={id:'fixture/r2',name:'R2 fixture',provider:'claude',provider_name:'Claude',status:'preview',price:{}};
 for(const models of [[regBare,regNamed],[regNamed,regBare]]){assert.deepEqual(selection({models:[]},{models},{}).spec.fields[0].options,[{value:'claude',label:'Claude'}]);
  const page=render((await modelsPage({catalog:{models:[]},directory:{models}})).body);assert.match(page,/class="xr-prov">Claude</);assert.doesNotMatch(page,/class="xr-prov">claude</);}
 console.log('models-find: native GET, provider spelling/dedup, intersected filters/offer/sort, default fold/availability, URL round trip passed');
})().catch(e=>{console.error(e);process.exitCode=1});
