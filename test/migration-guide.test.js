'use strict';
// No key on the page: a key's shape (sk- and 16 more), not the letters sk- (12-13: Shared 4.419.0's footer CSS has mask-image).
const assert=require('node:assert/strict');
const {boot}=require('./helpers/boot');
(async()=>{const t=await boot();try{const r=await t.get('/docs/migrate');assert.equal(r.status,200);for(const text of ['<h1>','TechArticle','OpenRouter','LiteLLM','Vercel','Portkey','routing/preview','Idempotency-Key','still under review'])assert.ok(r.text.includes(text),text);assert.ok(!/\bsk-[A-Za-z0-9_-]{16,}/.test(r.text),'no key on the page');}finally{await t.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
