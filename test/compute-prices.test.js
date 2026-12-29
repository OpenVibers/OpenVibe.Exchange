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
  for(const p of data.prices){assert.ok(p.hourly>0);assert.ok(p.source.startsWith('https://'));assert.equal(p.per_second,p.hourly/3600);
   // Each row carries the day it was read and a review date one week on.
   assert.equal(p.expires_at,Date.parse(p.checked_at)+7*24*60*60*1000,p.id);}
  // Read again on each provider's page on 2026-12-29, every row that day.
  assert.equal(data.checked_at,'2026-12-29T00:00:00Z');
  for(const p of data.prices)assert.equal(p.checked_at,'2026-12-29T00:00:00Z',p.id);
  const sources={'baseten':'https://www.baseten.co/pricing','daytona':'https://www.daytona.com/pricing','e2b':'https://e2b.dev/pricing','fly':'https://docs.fly.io/about/pricing','tierhive':'https://tierhive.com/api/pricing.php','runpod':'https://www.runpod.io/pricing'};
  for(const p of data.prices)assert.equal(p.source,sources[p.provider],p.id);
  // Daytona sells computers by the core (12-29): 1 core and 2 GB, core + 2 x memory, each number from its page. A core
  // is 1 or 2 vCPUs there, so the row has no vCPU count; the 2 vCPU rows of 12-12 are retired, their ids gone.
  for(const id of ['daytona-us-2x4','daytona-eu-2x4'])assert.ok(!data.prices.some(p=>p.id===id),`${id} is retired`);
  const cores=data.prices.filter(p=>p.cores);
  assert.deepEqual(cores.map(p=>[p.id,p.region]),[['daytona-us-1core-2gb','us'],['daytona-eu-1core-2gb','eu']]);
  for(const p of cores){assert.equal(p.kind,'cpu');assert.equal(p.cpu,null,'no vCPU count for a core');assert.equal(p.cores,1);assert.equal(p.ram_mb,2048);
   assert.equal(p.hourly,Math.round((.1008+2*.0162)*1e6)/1e6);assert.equal(p.hourly,0.1332);
   assert.equal(p.note,'$0.1008/h a core + 2 × $0.0162/h a GB of memory = $0.1332/h. A core is 1 or 2 vCPUs, the provider does not say which.');}
  assert.deepEqual(data.due,[],'no row is due on the day it was read');
  const reviewDue=Date.parse(data.checked_at)+7*24*60*60*1000;
  assert.doesNotMatch(computePage({...data,now:reviewDue-1}),/xc-stale/,'no old row: no line at all');
  assert.match(computePage({...data,now:reviewDue+1}),/14 of 14 prices are past their review date; they are marked below\./);
  const aged=data.prices.map(p=>p.provider==='baseten'?{...p,checked_at:'2026-12-12T00:00:00Z',expires_at:Date.parse('2026-12-19T00:00:00Z')}:p);
  assert.match(computePage({...data,prices:aged,now:reviewDue-1}),/2 of 14 prices were last read on 12 December; they are marked below\./,'one quiet line, by its date');
  // On /compute a core row is shown as one, with its sum, and never ranked beside the vCPU rows.
  const html=computePage({...data,now:reviewDue-1});
  assert.match(html,/1 core · 2 GB memory · US/);assert.doesNotMatch(html,/Daytona<\/b><small>[^<]*vCPU/);
  assert.match(html,/A core is 1 or 2 vCPUs, the provider does not say which\./);
  // Fly keeps its shared-cpu-2x rows and ids (OpenVibe.Run pins fly-iad-2x2); the on-demand Daytona GPU says its plan.
  assert.deepEqual(data.prices.filter(p=>p.provider==='fly').map(p=>[p.id,p.hourly]),[['fly-iad-2x2',13.39/720],['fly-ewr-2x2',13.39/720]]);
  assert.match(data.prices.find(p=>p.id==='daytona-4090-ondemand').plan,/Team plan/);
  assert.equal(data.prices.find(p=>p.id==='runpod-4090-pod').interruptible,false);
  // TierHive's hourly VPS: its own kind, priced from its feed (1 token = $1 on its page), billed by the hour.
  const vps=data.prices.filter(p=>p.kind==='vps');assert.equal(vps.length,4);
  const two=vps.find(p=>p.ram_mb===2048);assert.equal(two.provider,'tierhive');assert.equal(two.hourly,0.002344);assert.equal(two.billing_seconds,3600);assert.equal(two.network,'nat-ipv4');assert.equal(two.locations,19);
  const page=await t.get('/compute');assert.equal(page.status,200);assert.match(page.text,/Compute prices/);
  // Run it by the hour: VPS, browser and agent box, each a live ranking on Run, and the SDK call.
  assert.match(page.text,/id="hourly"/);
  for(const kind of ['linux','browser','code'])assert.match(page.text,new RegExp(`https://openvibe\\.run/api/v1/compute/offers\\?kind=${kind}`));
  assert.match(page.text,/run\.compute\.offers/);
  assert.match(page.text,/id="vps"/);assert.match(page.text,/Hourly VPS/);assert.match(page.text,/\$0\.000136/,'a tiny price keeps its digits');assert.match(page.text,/128 MB · 1 GB NVMe · 20 locations/);assert.doesNotMatch(page.text,/\$0\.000</);assert.match(page.text,/Model prices/);
  assert.match((await t.get('/')).text,/href="\/compute"/);
  assert.match(page.text,/openvibe\.compare\/compute/);
  const docs=await t.get('/api');assert.match(docs.text,/GET \/api\/compute\/prices/);assert.match(docs.text,/Access-Control-Allow-Origin: \*/);assert.match(docs.text,/max-age=60/);
  const map=await t.get('/sitemap.xml');assert.match(map.text,/https:\/\/openvibe\.exchange\/compute<\/loc>/);
  assert.match((await t.get('/llms.txt')).text,/https:\/\/openvibe\.exchange\/compute/);
  process.stdout.write('compute catalogue: dated source prices, spot distinction, units and model/compute links passed\n');
 }finally{await t.close();}
})().catch(e=>{process.stderr.write(String(e.stack)+'\n');process.exitCode=1;});
