'use strict';
const assert=require('node:assert/strict');
const {boot}=require('./helpers/boot');
const {createFakeAi}=require('./helpers/ai');
const {computePage}=require('../server/views/platform');
(async()=>{
 const t=await boot({ai:createFakeAi()});
 try {
  const r=await t.get('/api/compute/prices');assert.equal(r.status,200,r.text);
  assert.equal(r.headers.get('access-control-allow-origin'),'*');assert.match(r.headers.get('cache-control'),/max-age=60/);
  const options=await t.get('/api/compute/prices',{method:'OPTIONS'});assert.equal(options.status,204);assert.equal(options.headers.get('access-control-allow-origin'),'*');
  const data=JSON.parse(r.text);assert.equal(data.prices.length,14);
  assert.equal(data.prices.find(p=>p.id==='daytona-4090-preemptible').interruptible,true);
  for(const p of data.prices){assert.ok(p.hourly>0);assert.ok(p.expires_at>Date.parse(p.checked_at));assert.ok(p.source.startsWith('https://'));assert.equal(p.per_second,p.hourly/3600);}
  // Review dates are fixed data; exercise freshness on both sides of the deadline, not on the CI clock.
  assert.equal(data.checked_at,'2026-12-12T00:00:00Z');   // re-read from each provider's page on 2026-12-12
  const reviewDue=Date.parse(data.checked_at)+7*24*60*60*1000;
  assert.ok(data.prices.every(p=>p.expires_at===reviewDue),'the book carries its one-week review date');
  assert.doesNotMatch(computePage({...data,now:reviewDue-1}),/past their review date/);
  assert.match(computePage({...data,now:reviewDue+1}),/past their review date/);
  for(const p of data.prices){assert.equal(p.checked_at,data.checked_at);assert.equal(p.source,{'baseten':'https://www.baseten.co/pricing','daytona':'https://www.daytona.io/pricing','e2b':'https://e2b.dev/pricing','fly':'https://docs.fly.io/about/pricing','tierhive':'https://tierhive.com/api/pricing.php','runpod':'https://www.runpod.io/pricing'}[p.provider]);}
  // TierHive's hourly VPS (12-05): its own kind, priced from its feed, billed by the hour, a whole small server.
  const vps=data.prices.filter(p=>p.kind==='vps');assert.equal(vps.length,4);
  const two=vps.find(p=>p.ram_mb===2048);assert.equal(two.provider,'tierhive');assert.equal(two.hourly,0.002344);assert.equal(two.billing_seconds,3600);assert.equal(two.network,'nat-ipv4');
  const page=await t.get('/compute');assert.equal(page.status,200);assert.match(page.text,/Compute prices/);
  // Run it by the hour: VPS, browser and agent box, each a live ranking on Run, and the SDK call.
  assert.match(page.text,/id="hourly"/);
  for(const kind of ['linux','browser','code'])assert.match(page.text,new RegExp(`https://openvibe\\.run/api/v1/compute/offers\\?kind=${kind}`));
  assert.match(page.text,/run\.compute\.offers/);
  assert.match(page.text,/id="vps"/);assert.match(page.text,/Hourly VPS/);assert.match(page.text,/\$0\.000136/,'a tiny price keeps its digits');assert.match(page.text,/128 MB · 1 GB NVMe/);assert.doesNotMatch(page.text,/\$0\.000</);assert.match(page.text,/Model prices/);
  assert.match((await t.get('/')).text,/href="\/compute"/);
  assert.match(page.text,/openvibe\.compare\/compute/);
  const docs=await t.get('/api');assert.match(docs.text,/GET \/api\/compute\/prices/);assert.match(docs.text,/Access-Control-Allow-Origin: \*/);assert.match(docs.text,/max-age=60/);
  const map=await t.get('/sitemap.xml');assert.match(map.text,/https:\/\/openvibe\.exchange\/compute<\/loc>/);
  assert.match((await t.get('/llms.txt')).text,/https:\/\/openvibe\.exchange\/compute/);
  process.stdout.write('compute catalogue: dated source prices, spot distinction, units and model/compute links passed\n');
 }finally{await t.close();}
})().catch(e=>{process.stderr.write(String(e.stack)+'\n');process.exitCode=1;});
