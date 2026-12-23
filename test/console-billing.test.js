'use strict';
// Billing readings and the free allowance on the console's Runs and Usage (plan 260; views/console-billing.js): a reading
// waiting in AI reads differently from one being sent, an allowance that never resets says "Never", a reading's key
// (which carries the run's id) is never shown, and a panel AI could not read is said, not left out.
//   node test/console-billing.test.js
const assert = require('assert');
const { runsSection } = require('../server/views/console-runs');
const { usageSection } = require('../server/views/console-usage');

const RUN = 'run_01M9AAAAAAAAAAAAAAAAAAAAA1';
const USR = 'usr_01KKT9AC60ABCDEFGHJKMNP001';
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const key = (n) => `ai:usage:${RUN}:${n}`;

// ── The run page: AI's nested run, each reading where it is ──
const run = {
    id: RUN, status: 'succeeded', workflow: { key: 'ai.complete' }, requester: { type: 'service', id: 'chat' },
    provenance: { provider: 'gemini', model: 'gemma-4' }, usage: { tokens_in: 1200, tokens_out: 340, cost_usd: 0.0004, attempts: 1 },
    created_at: '2026-12-22T09:00:00.000Z',
    explain: { usage_readings: [
        { idempotency_key: key(1), state: 'queued', delivery: 'held', attempts: 0, queued_at: '2026-12-22T09:00:01.000Z', free_allowance_used: 1200 },
        { idempotency_key: key(2), state: 'queued', delivery: 'sending', attempts: 0, queued_at: '2026-12-22T09:00:01.000Z' },
        { idempotency_key: key(3), state: 'queued', delivery: 'retrying', attempts: 2, next_attempt_at: '2026-12-22T09:05:00.000Z', last_error: 'billing 503 <b>down</b>' },
        { idempotency_key: key(4), state: 'sent', delivery: 'sent', attempts: 1, sent_at: '2026-12-22T09:00:03.000Z' },
        { idempotency_key: key(5), state: 'failed', delivery: 'refused', attempts: 1, rejected_at: '2026-12-22T09:00:03.000Z' },
        { idempotency_key: key(6), state: 'unknown', delivery: 'unknown', missing: true },
        { idempotency_key: key(7), state: 'queued' },   // an older AI: queued says nothing about sending
    ] },
};
const page = runsSection({ run });
const words = text(page);
for (const w of ['Billing readings', 'Held in AI', 'Nothing sends readings from this host yet', 'Sending', 'On its way to Billing now',
    'Retrying', 'next try 2026-12-22 09:05 UTC', 'Sent', 'Billing has it', 'Refused', 'AI does not send it again', 'Not in AI',
    'That does not mean Billing has it', 'Waiting to send', '1,200 from the free allowance']) assert.ok(words.includes(w), `run page says "${w}"`);
assert.ok(!words.includes(RUN) && !page.includes('ai:usage:'), 'a reading\'s key is not shown');
assert.ok(page.includes('billing 503 &lt;b&gt;down&lt;/b&gt;') && !page.includes('<b>down</b>'), 'the send error is escaped');
for (const w of ['ai.complete', 'gemini · gemma-4', '1,200 / 340', 'chat']) assert.ok(words.includes(w), `the summary reads AI's nested run: ${w}`);
assert.ok(!text(runsSection({ run: { ...run, explain: {} } })).includes('Billing readings'), 'no readings, no section');

// ── The usage page: the pipe, counts by where they are, the last errors, the free allowance ──
const report = (over = {}) => ({
    total: { requests: 3, tokens_in: 30, tokens_out: 9, tokens_cached: 0, cost_usd: 0.01 }, truncated: false,
    byDay: [{ key: '2026-12-22', requests: 3, cost_usd: 0.01 }], byRequester: [], byWorkflow: [], byModel: [],
    filters: { from: '2026-12-22', to: '2026-12-22', requester: '' }, invalid_filters: [],
    names: { [`user:${USR}`]: { name: 'Alex', handle: 'alex' } },
    billing_readings: { enabled: true, relay: false, delivery: 'held', counts: { queued: 7, retrying: 2, sent: 40, failed: 1 },
        failures: [{ idempotency_key: key(3), run_id: RUN, state: 'queued', delivery: 'retrying', attempts: 2, queued_at: '2026-12-22T09:00:01.000Z', last_error: 'timeout' }] },
    free_allowance: [
        { subject: `user:${USR}`, provider: 'gemini', metric: 'output-tokens:gemma-4', period_end: 8.64e15, free_used: 400, free_allowance: 1000, bonus: 0, remaining: 600, resets: 'never' },
        { subject: 'service:chat', provider: 'cerebras', metric: 'input-tokens', period_end: Date.UTC(2026, 11, 23), free_used: 10, free_allowance: 50, bonus: 0, remaining: 40, resets: 'day' },
        { subject: 'service:live', provider: 'groq', metric: 'input-tokens', period_end: 0, free_used: 5, free_allowance: null, bonus: null, remaining: null, resets: 'unknown' },
    ],
    panels: { billing_readings: 'ok', free_allowance: 'ok' },
    ...over,
});
const NOW = Date.UTC(2026, 11, 22, 12);
const usage = usageSection(report(), { now: NOW });
const u = text(usage);
assert.ok(/Billing readings Held in AI/.test(u) && u.includes('nothing on this host sends them to Billing'), 'the pipe is held, in words');
assert.ok(/Held in AI 7 /.test(u) && !/Retrying 2 /.test(u) && /Sent 40 /.test(u) && /Refused 1 /.test(u), `held, nothing retries: ${u.slice(u.indexOf('Billing readings'), u.indexOf('Billing readings') + 300)}`);
assert.ok(usage.includes(`href="/console/runs/${RUN}"`) && !u.includes(RUN) && !usage.includes('ai:usage:'), 'an error opens its run; no key or id as text');
const sending = text(usageSection(report({ billing_readings: { ...report().billing_readings, relay: true, delivery: 'on' } }), { now: NOW }));
assert.ok(/Billing readings Sending to Billing/.test(sending) && /Sending 5 /.test(sending) && /Retrying 2 /.test(sending), 'with a relay the same readings are being sent, waiting and retrying apart');
assert.ok(u.includes('Free allowance 3') && usage.includes('<th scope="col">Resets</th>'), 'a free allowance table with a Resets column');
assert.ok(/Alex @alex gemini Output tokens gemma-4 400 1,000 600 Never One-time/.test(u), `a one-time allowance never resets, by name: ${u.slice(u.indexOf('Free allowance'), u.indexOf('Free allowance') + 400)}`);
assert.ok(/Chat Service cerebras Input tokens 10 50 40 Each day next 23 Dec 2026/.test(u), 'a daily allowance says when it starts again');
assert.ok(/Live Service groq Input tokens 5 Unknown Unknown Unknown No current price card/.test(u), 'unknown terms are said, never 0');
const down = text(usageSection(report({ billing_readings: null, free_allowance: null, panels: { billing_readings: 'unavailable', free_allowance: 'off' } }), { now: NOW }));
assert.ok(down.includes('AI did not answer for the Billing readings in time') && down.includes('This host has no free allowance'), 'a panel AI could not read is said');
const empty = text(usageSection(report({ total: { requests: 0 }, byDay: [], free_allowance: [] }), { now: NOW }));
assert.ok(empty.includes('No AI use') && empty.includes('Held in AI') && empty.includes('Nobody has used any free allowance this period'), 'an empty range still shows the readings');
assert.ok(!text(usageSection(report({ billing_readings: undefined, free_allowance: undefined, panels: undefined }), { now: NOW })).includes('Billing readings'), 'an older AI, no section');
// A held pipe retries nothing: AI reads every unsent row 'held' when no relay runs, even one whose earlier send failed
// (counts.retrying counts rows with a last error, whatever the pipe), so the counts never say "Retrying" beside it.
const heldErr = { idempotency_key: key(3), run_id: RUN, state: 'queued', delivery: 'held', attempts: 2, queued_at: '2026-12-22T09:00:01.000Z', last_error: 'billing 503' };
for (const pipe of [{ enabled: true, relay: false, delivery: 'held' }, { enabled: true, relay: false }, { enabled: false, relay: false, delivery: 'off' }]) {
    const held = text(usageSection(report({ billing_readings: { ...pipe, counts: { queued: 7, retrying: 2, sent: 40, failed: 1 }, failures: [heldErr] } }), { now: NOW }));
    const stats = held.slice(held.indexOf('Billing readings'), held.indexOf('Last send errors'));
    assert.ok(!/Retrying/.test(stats) && /(Held in AI|Waiting) 7 /.test(stats), `${JSON.stringify(pipe)}: every unsent reading waits, none retries: ${stats}`);
}
// The previous AI release read a pruned outbox row as { state: 'sent', pruned: true }; a missing row is no
// acknowledgement (expiry removes readings Billing never took), so it reads "Not in AI", never "Billing has it".
const pruned = text(runsSection({ run: { ...run, explain: { usage_readings: [{ idempotency_key: key(1), state: 'sent', pruned: true }] } } }));
assert.ok(/Reading 1 Not in AI AI no longer keeps this reading\. That does not mean Billing has it/.test(pruned) && !/\bSent\b/.test(pruned), `a pruned reading is not "sent": ${pruned.slice(pruned.indexOf('Billing readings'))}`);
// A value AI sends that this page does not know reads as unknown, even when it names an Object.prototype key: a
// delivery of "constructor" or "toString" once threw, and the whole Runs or Usage page answered 502.
for (const odd of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const one = text(runsSection({ run: { ...run, explain: { usage_readings: [{ idempotency_key: key(1), state: odd, delivery: odd }] } } }));
    assert.ok(/Reading 1 Not in AI/.test(one) && one.includes('ai.complete'), `a reading in "${odd}" reads as not in AI: ${one.slice(one.indexOf('Billing readings'))}`);
    const queued = text(runsSection({ run: { ...run, explain: { usage_readings: [{ idempotency_key: key(1), state: 'queued', delivery: odd }] } } }));
    assert.ok(/Reading 1 Waiting to send/.test(queued), `a queued reading in "${odd}" waits: ${queued.slice(queued.indexOf('Billing readings'))}`);
    const odds = text(usageSection(report({ billing_readings: { enabled: true, relay: false, delivery: odd, counts: { queued: 7, retrying: 2, sent: 40, failed: 1 }, failures: [{ ...heldErr, state: odd, delivery: odd }] },
        free_allowance: [{ subject: 'service:chat', provider: 'cerebras', metric: `${odd}:gemma-4`, period_end: 0, free_used: 1, free_allowance: 2, bonus: 0, remaining: 1, resets: odd }] }), { now: NOW }));
    assert.ok(/Billing readings Held in AI/.test(odds) && /Held in AI 7 /.test(odds) && /Last send errors.* Not in AI 2026-12-22/.test(odds),
        `the pipe in "${odd}" reads from relay and enabled: ${odds.slice(odds.indexOf('Billing readings'), odds.indexOf('Billing readings') + 300)}`);
    assert.ok(!/function|native code|\[object/.test(odds) && new RegExp(`Chat Service cerebras ${odd} gemma-4 1 2 1 Unknown`).test(odds), `a metric "${odd}" is said as it is: ${odds.slice(odds.indexOf('Free allowance'))}`);
}
console.log('console-billing: readings in words on Runs and Usage, a free allowance that never resets says Never');
