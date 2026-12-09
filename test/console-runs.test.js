'use strict';
// The owner console's Runs, designed (server/views/console-runs.js; 12-09, UI note #295: the section printed its JSON
// with 38 internal ids). Who asked is in words, a run's id is only in its link, statuses read as words, the next page
// keeps the filters, and a run opens as a summary.
//   node test/console-runs.test.js
const assert = require('assert');
const { runsSection, asker } = require('../server/views/console-runs');
const { SECTIONS } = require('../server/views/console-ai');

assert.strictEqual(SECTIONS.runs, runsSection, 'the console draws Runs, not its JSON');
assert.deepStrictEqual([asker('service', 'live'), asker('user', 'usr_01ABC'), asker('app', 'app_1'), asker('project', 'prj_01XYZ')], ['live', 'a person', 'an app', 'a project']);

const rows = [
    { id: 'run_01M9AAAAAAAAAAAAAAAAAAAAA1', status: 'succeeded', workflow_key: 'ai.complete', requester_type: 'user', requester_id: 'usr_01JAB2C3D4E5F6G7H8J9K0MNPQ', provider_key: 'gemini', model_key: 'gemma-4-26b', tokens_in: 1200, tokens_out: 340, cost_usd: 0.0004, created_at: '2026-12-09T09:00:00.000Z' },
    { id: 'run_01M9AAAAAAAAAAAAAAAAAAAAA2', status: 'failed', workflow_key: 'rundown.write', requester_type: 'project', requester_id: 'prj_01M4XE52PGAAAAAAAAAAAAAAAA', provider_key: 'deepseek', model_key: 'v4-flash', error_code: 'provider.timeout', fallback_used: 1, created_at: '2026-12-09T08:59:00.000Z' },
    { id: 'run_01M9AAAAAAAAAAAAAAAAAAAAA3', status: 'succeeded', workflow_key: 'rundown.write', requester_type: 'service', requester_id: 'live', created_at: '2026-12-09T08:58:00.000Z' },
];
const html = runsSection({ rows, next: 'run_01M9AAAAAAAAAAAAAAAAAAAAA3', filters: { status: 'failed', workflow: '' }, facets: { workflows: ['ai.complete', 'rundown.write'], requesters: ['service:live', 'user:usr_01JAB2C3D4E5F6G7H8J9K0MNPQ'] } });
const text = html.replace(/<[^>]+>/g, ' ');
assert.ok(!/usr_|prj_|run_/.test(text), `no internal id as text: ${text.match(/(usr_|prj_|run_)\S+/)}`);
assert.ok(html.includes('href="/console/runs/run_01M9AAAAAAAAAAAAAAAAAAAAA1"'), 'a run opens from its row');
for (const words of ['Worked', 'Failed', 'a person', 'a project', 'live', 'gemini · gemma-4-26b', 'provider.timeout', 'fallback', '1,200 / 340']) assert.ok(text.includes(words), words);
assert.ok(html.includes('before=run_01M9AAAAAAAAAAAAAAAAAAAAA3') && html.includes('status=failed'), 'Older runs keeps the filters');
assert.ok(!html.includes('usr_01JAB2C3D4E5F6G7H8J9K0MNPQ'), 'a person\'s id is not even in the filter list');

const one = runsSection({ run: { ...rows[1], attempts: 2, finished_at: '2026-12-09T08:59:30.000Z' } });
assert.ok(/How it went[\s\S]*Failed/.test(one) && one.includes('Attempts') && !/prj_01M4XE52PG/.test(one.replace(/<[^>]+>/g, ' ')), 'a run reads as a summary');
assert.ok(runsSection({ run: null }).includes('No such run'));
console.log('console-runs: who asked in words, ids only in links, a run as a summary');
