'use strict';
// Plan 210: a Standard Search that read its sources and then failed to write the answer said only "The sources did not
// give an answer this time". AI #995 adds no_answer { step, reason, sources }; the search page now says which step
// failed, on the full page and on the streamed one, and keeps the old line for an AI that does not send it yet.
const assert = require('assert');
const { runSearch, streamSearch } = require('../server/http/search');
const views = require('../server/views/search');

(async () => {
    let pass = 0;
    const ok = (m) => { pass++; console.log(`  ✓ ${m}`); };
    const OLD = /The sources did not give an answer this time; the results are below\./;

    const hit = { title: 'Lantern makers in Lisbon', url: 'https://example.org/lisbon', snippet: 's', engines: ['brave'], engine: 'brave', excerpt: 'Five lantern makers open their workshops' };
    const receipt = { engine: 'multi', depth: 'standard', cost_usd: 0.004, time_ms: 5200, engines: ['brave'], calls: [], reads: [{ url: hit.url, status: 'ok' }],
        steps: [{ step: 'answer', status: 'error', reason: 'provider.unavailable' }, { step: 'answer', status: 'error', reason: 'provider.unavailable', attempt: 2 }] };
    const failedWrite = { results: [hit], answer: null, no_answer: { step: 'answer', reason: 'provider.unavailable', sources: 6 }, queries: { asked: ['lantern makers'] }, receipt };
    const line = (out) => { const m = /<p class="xs-note">([^<]*)<\/p>/.exec(views.multiResults(out, [{ id: 'brave' }])); return m ? m[1] : null; };

    // The full page: AI answers the one v2 call with no_answer, and the page says the write failed, from how many sources.
    const ai = { meRequest: async () => failedWrite };
    const out = await runSearch({ ai, token: 't', body: { q: 'lantern makers', depth: 'standard', answer: 'true' }, kind: 'web', engines: [] });
    const page = views.searchPage({ engines: [{ id: 'brave', kinds: ['web'] }], query: { q: 'lantern makers', kind: 'web', depth: 'standard', answer: true }, multi: out.multi });
    assert.match(page, /Writing the answer from 6 sources failed: no model was free to write it\. The results are below\./);
    assert.ok(!OLD.test(page), 'not the line that blamed the sources');
    assert.match(page, /Lantern makers in Lisbon/, 'the results are still there');
    ok('the page says writing the answer failed, from 6 sources, and why');

    assert.strictEqual(line({ ...failedWrite, no_answer: { step: 'answer', reason: 'policy.floor_refused', sources: 1 } }), 'Writing the answer from 1 source failed: the safety rules refused it. The results are below.');
    assert.strictEqual(line({ ...failedWrite, no_answer: { step: 'answer', reason: 'output.empty', sources: 3 } }), 'Writing the answer from 3 sources failed: the model sent back no text. The results are below.');
    assert.strictEqual(line({ ...failedWrite, no_answer: { step: 'answer', reason: 'budget', sources: 3 } }), 'Writing the answer from 3 sources failed: it did not fit the cost limit. The results are below.');
    assert.strictEqual(line({ ...failedWrite, no_answer: { step: 'answer', reason: 'stopped', sources: 3 } }), 'Writing the answer was stopped. The results are below.');
    assert.strictEqual(line({ ...failedWrite, no_answer: { step: 'sources', reason: 'policy.floor', sources: 0 } }), 'No source could be used: the safety rules held back every result, so no answer was written. The results are below.');
    assert.strictEqual(line({ ...failedWrite, results: [], no_answer: { step: 'search', reason: 'no_results', sources: 0 } }), 'The search found nothing to write an answer from.');
    ok('each step in words: a refusal, a blank write, the cost limit, a stop, every source held back, nothing found');

    // A reason this page does not know is never shown as a code; a bad count is left out; a step it does not know, or an
    // AI from before no_answer, keeps the general line.
    const odd = line({ ...failedWrite, no_answer: { step: 'answer', reason: 'weird.code<script>', sources: '6<b>' } });
    assert.strictEqual(odd, 'Writing the answer failed. The results are below.');
    assert.match(line({ ...failedWrite, no_answer: { step: 'rerank', reason: 'x', sources: 2 } }), OLD);
    assert.match(line({ ...failedWrite, no_answer: undefined }), OLD, 'an AI without no_answer keeps the old line');
    assert.match(line({ ...failedWrite, no_answer: 'answer' }), OLD);
    ok('an unknown reason names the step only; an unknown step or an older AI keeps the general line');

    // A stopped search is the stop, not a failed step; an answered search says nothing of a failure.
    assert.strictEqual(line({ ...failedWrite, receipt: { ...receipt, stopped: 'stopped' } }), null);
    const answered = views.multiResults({ ...failedWrite, answer: { text: 'Five makers [1].', citations: [] }, no_answer: { step: 'answer', reason: 'output.empty', sources: 2 } }, []);
    assert.ok(!/Writing the answer/.test(answered) && /Five makers/.test(answered), 'an answer wins over a stray no_answer');
    ok('a stopped search and an answered one say no step failed');

    // Streamed: the answer event already says why, and the end says it again with the receipt.
    const sent = [];
    const streamingAi = { meStream: async (token, path, opts) => {
        opts.onEvent('results', { stage: 'read', results: [hit] });
        opts.onEvent('answer', { answer: null, no_answer: failedWrite.no_answer });
        opts.onEvent('done', failedWrite);
    } };
    await streamSearch({ ai: streamingAi, token: 't', body: { q: 'lantern makers', depth: 'standard', answer: 'true' }, engines: [{ id: 'brave' }], apiBase: null, dive: null, write: (event, data) => sent.push([event, data]) });
    const afterAnswer = sent[2];
    assert.strictEqual(afterAnswer[0], 'html');
    assert.match(afterAnswer[1].live, /Writing the answer from 6 sources failed: no model was free to write it\./, 'while it finishes');
    assert.ok(!OLD.test(afterAnswer[1].live));
    const end = sent[sent.length - 1];
    assert.strictEqual(end[0], 'done');
    assert.match(end[1].live, /Writing the answer from 6 sources failed: no model was free to write it\./, 'at the end');
    ok('streamed: the step that failed is said as soon as the answer event comes, and at the end');

    console.log(`search no-answer page: ${pass} passed`);
})().catch((err) => { console.error(err); process.exit(1); });
