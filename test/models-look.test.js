'use strict';
// Data/status siblings of the mounted models page: no provider calls, only supplied mock catalogue rows.
const assert=require('node:assert/strict');
const { directoryList,directoryDetail,select }=require('../server/model-directory');
const { modelsPage }=require('../server/public-pages');
const { render }=require('../server/render/html');
const row=(id,provider,name,status,price,more={})=>({id,provider,provider_name:provider,name,status,routing_enabled:status==='available',price,...more});
const rows=[row('z/1','Zeta','Zeta available one','available',{input_per_million:0,output_per_million:0},{modalities:['text','image'],capabilities:{coder:true}}),row('z/2','Zeta','Zeta available two','available',{input_per_million:1,output_per_million:0}),row('g/1','Google','Google paid input','available',{input_per_million:1,output_per_million:0}),row('q/1','No Quote','Unknown one','available',{}),row('q/2','No Quote','Unknown two','available',{}),row('a/1','Alpha','Preview alpha','preview',{}),row('b/1','Beta','Spotted beta','spotted',{}),row('c/1','Cedar','Retired cedar','retired',{})];
const html=directoryList(rows,{});
assert.match(html,/aria-current="true">Available<span>5<\/span>/);
assert.ok(!html.includes('Preview alpha')&&!html.includes('Spotted beta')&&!html.includes('Retired cedar'));
assert.match(html,/href="\/models\?status=all#directory-more">All<span>8<\/span>/);
assert.ok(html.indexOf('Zeta available one')<html.indexOf('Google paid input'),'more callable models first');
assert.match(html,/<span class="xr-free">1 free<\/span>/);
const google=html.match(/<details[^>]*>\s*<summary>[\s\S]*?<\/details>/g).find(x=>x.includes('Google paid input'));
assert.match(google,/<svg/); assert.ok(google.includes('from $0/M out')&&!google.includes('xr-free'),'zero output with paid input is not called free');
const unpriced=html.match(/<details[^>]*>\s*<summary>[\s\S]*?<\/details>/g).find(x=>x.includes('Unknown one'));
assert.equal((unpriced.match(/Not priced/g)||[]).length,1);assert.equal((unpriced.match(/class="xr-price"/g)||[]).length,0);
assert.match(html,/text, code, pictures/);assert.match(html,/aria-labelledby="xr-l[0-9]+"/);
// Exercise the maker summary, not matching amounts/capability labels from unrelated rows.
const offer=(i,input,output,more={})=>row('fixture/'+i,'Fixture','Model '+i,'available',
    {input_per_million:input,output_per_million:output},more);
const summaryOf=models=>directoryList(models).match(/<summary>([\s\S]*?)<\/summary>/)[1];
const mixed=summaryOf(Array.from({length:60},(_,i)=>i<9?offer(i,0,0):i<48?offer(i,.25,.75):offer(i,null,null)));
assert.match(mixed,/>60 models</);assert.match(mixed,/>9 free</);assert.match(mixed,/>from \$0\.75\/M out</);
assert.match(summaryOf([offer(0,0,0),offer(1,'0','0')]),/>free</);
const partial=summaryOf([offer(0,0,0),offer(1,null,null)]);
assert.match(partial,/>1 free</);assert.doesNotMatch(partial,/>free<|from \$0/);
const paid=summaryOf([offer(0,.4,1.5),offer(1,.1,.5)]);
assert.match(paid,/>from \$0\.5\/M out</);assert.doesNotMatch(paid,/xr-free/);
const caps={provider_name:'Fixture (the last fallback)',modalities:['chat','audio','video','tools']};
const capPage=directoryList([offer(0,0,0,caps)]);
for(const extra of [caps,{provider_name:caps.provider_name}]){
    const head=summaryOf([offer(0,0,0,extra)]);
    assert.match(head,/<span class="xr-prov">Fixture \(the last fallback\)<\/span>/);
    assert.equal(head.split('the last fallback').length-1,1);
}
const labelId=capPage.match(/role="img" aria-labelledby="([^"]+)"/)[1];
const stackId=capPage.match(/role="img"[^>]*><use href="#([^"]+)"/)[1];
assert.equal(capPage.match(new RegExp('<span id="'+labelId+'">([^<]+)</span>'))[1],'Chat, Audio, Video');
assert.equal((capPage.match(new RegExp('<symbol id="'+stackId+'"[^>]*>(.*?)</symbol>'))[1].match(/<use /g)||[]).length,3);
const all=directoryList(rows,{status:'all',q:''});
assert.match(all,/aria-current="true">All<span>8<\/span>/);assert.ok(all.indexOf('Zeta available one')<all.indexOf('Preview alpha'),'available makers before preview/spotted/retired');
assert.match(all,/Preview alpha[\s\S]*?<span class="xr-use">Details<\/span>/);assert.ok(all.includes('Retired cedar'));
assert.ok(directoryList(rows,{status:'retired'}).includes('Retired cedar'));assert.equal(select(rows,{}).length,8,'API/feed default remains all');
// available-use-destination: a registry row the live catalogue does not carry (available, routing on) opens
// directoryDetail, which has no call; its label must not promise one. Any row still saying Use must land on a call.
{
    const routed=row('parasail/fixture-0','Parasail','Parasail fixture 0','available',{input_per_million:.25,output_per_million:.75});
    const listed=directoryList([routed],{},['fixture/top']);
    const label=listed.match(/<li class="xr-row[^"]*"><a href="([^"]+)">[\s\S]*?<span class="xr-use">([^<]+)<\/span><\/a><\/li>/);
    assert.equal(label[1],'/models/parasail%2Ffixture-0');
    const destination=directoryDetail(routed);
    if(label[2]==='Use')assert.match(destination,/openvibe\.chat\/vibe\?models=|Try it/,'Use implies a call action on the page it opens');
    assert.equal(label[2],'Details','a row outside the live catalogue says Details');
    assert.doesNotMatch(directoryList(rows,{status:'all'}),/<span class="xr-use">Use<\/span>/,'no registry row says Use');
}
// tiny-positive-price: a positive rate card below four decimals is never shown as an exact $0 (it is not free).
{
    const tiny=row('fixture/tiny','Fixture','Tiny paid','available',{input_per_million:0.00001,output_per_million:0.00002});
    const listed=directoryList([tiny]);
    const shown=listed.match(/<span class="xr-price">In (\$[^ ]+) · Out (\$[^<]+)<\/span>/);
    assert.ok(shown,'the row shows its price');
    assert.notEqual(shown[1],'$0','positive input is not $0');assert.notEqual(shown[2],'$0','positive output is not $0');
    assert.equal(shown[1],'$0.00001');assert.equal(shown[2],'$0.00002');
    assert.match(summaryOf([tiny]),/>from \$0\.00002\/M out</);assert.doesNotMatch(summaryOf([tiny]),/xr-free/);
    assert.match(directoryList([row('fixture/zero','Fixture','Zero','available',{input_per_million:0,output_per_million:0})]),/In \$0 · Out \$0/,'an exact zero stays $0');
}
(async()=>{const catalog={models:[{slug:'fixture/top',name:'Top catalogue fixture',family:'Fixture',offers:[{provider:'fixture',status:'up',access:'AUTHORIZED_WHOLESALE',kind:'chat',price:{in:0,out:0}}]}]};for(const query of [{},{status:'all'}])assert.ok(render((await modelsPage({catalog,directory:{models:rows},query})).body).includes('Top catalogue fixture'),'all and available both preserve the catalogue');console.log('models look: counts, explicit statuses, callable priority, known and missing prices, marks, capabilities and catalogue passed');})().catch(e=>{console.error(e);process.exit(1)});
// tiny-positive-price, the twin: the live catalogue's cards above the registry format the same rate card.
(async()=>{const catalog={models:[{slug:'tiny/one',name:'Tiny one',family:'Tiny',offers:[{provider:'tiny',status:'up',access:'AUTHORIZED_WHOLESALE',kind:'chat',price:{in:0.00001,out:0.00002}}]}]};
    const page=render((await modelsPage({catalog,directory:{models:[]},query:{}})).body);
    assert.match(page,/Price in \/ out<\/dt><dd[^>]*>\$0\.00001 \/ \$0\.00002<\/dd>/,'the catalogue card shows the positive prices, not $0');
    console.log('models look: tiny positive prices on catalogue cards passed');})().catch(e=>{console.error(e);process.exit(1)});
