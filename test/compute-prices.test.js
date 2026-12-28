'use strict';
const assert=require('node:assert/strict');
const {boot}=require('./helpers/boot');
const {createFakeAi}=require('./helpers/ai');
const {computePage}=require('../server/views/platform');
const {assertBook}=require('./helpers/compute-readings');
(async()=>{
 const t=await boot({ai:createFakeAi()});
 try {
  const r=await t.get('/api/compute/prices');assert.equal(r.status,200,r.text);
  assert.equal(r.headers.get('access-control-allow-origin'),'*');assert.match(r.headers.get('cache-control'),/max-age=60/);
  const options=await t.get('/api/compute/prices',{method:'OPTIONS'});assert.equal(options.status,204);assert.equal(options.headers.get('access-control-allow-origin'),'*');
  const data=JSON.parse(r.text);const reviewDue=assertBook(data);
  assert.doesNotMatch(computePage({...data,now:reviewDue-1}),/past their review date/);
  assert.match(computePage({...data,now:reviewDue}),/past their review date/);
  assert.doesNotMatch(computePage({...data,now:reviewDue}),/xc-tag is-best/);
  const page=await t.get('/compute');assert.equal(page.status,200);assert.match(page.text,/Compute prices/);
  // Run it by the hour: VPS, browser and agent box, each a live ranking on Run, and the SDK call.
  assert.match(page.text,/id="hourly"/);
  for(const kind of ['linux','browser','code'])assert.match(page.text,new RegExp(`https://openvibe\\.run/api/v1/compute/offers\\?kind=${kind}`));
  assert.match(page.text,/run\.compute\.offers/);
  assert.doesNotMatch(page.text,/href="#vps"|id="vps"/);assert.match(page.text,/Model prices/);
  assert.match((await t.get('/')).text,/href="\/compute"/);
  assert.match(page.text,/openvibe\.compare\/compute/);
  const docs=await t.get('/api');assert.match(docs.text,/GET \/api\/compute\/prices/);assert.match(docs.text,/Access-Control-Allow-Origin: \*/);assert.match(docs.text,/max-age=60/);
  const map=await t.get('/sitemap.xml');assert.match(map.text,/https:\/\/openvibe\.exchange\/compute<\/loc>/);
  assert.match((await t.get('/llms.txt')).text,/https:\/\/openvibe\.exchange\/compute/);
  process.stdout.write('compute catalogue: dated source prices, spot distinction, units and model/compute links passed\n');
 }finally{await t.close();}
})().catch(e=>{process.stderr.write(String(e.stack)+'\n');process.exitCode=1;});
