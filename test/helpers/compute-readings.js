'use strict';
const assert = require('node:assert/strict');

// The December 19 price book is a dated data fixture, not today's offer list.
function assertBook(data) {
    assert.equal(data.checked_at, '2026-12-19T00:00:00Z');
    assert.equal(data.prices.length, 9);
    assert.equal(new Set(data.prices.map(p => p.id)).size, 9, 'display readings have distinct IDs');
    assert.deepEqual(data.prices.map(p => p.provider).sort(), [
        'baseten', 'baseten', 'daytona', 'daytona', 'daytona', 'daytona', 'e2b', 'fly', 'runpod',
    ]);
    const due = Date.parse(data.checked_at) + 7 * 24 * 60 * 60 * 1000;
    const sources = {
        baseten: 'https://www.baseten.co/pricing',
        daytona: 'https://www.daytona.io/pricing',
        e2b: 'https://e2b.dev/pricing',
        fly: 'https://fly.io/pricing',
        runpod: 'https://www.runpod.io/gpu-models/rtx-4090',
    };
    for (const p of data.prices) {
        assert.equal(p.checked_at, data.checked_at);
        assert.equal(p.expires_at, due);
        assert.equal(p.currency, 'USD');
        assert.ok(p.hourly > 0);
        assert.equal(p.per_second, p.hourly / 3600);
        assert.equal(p.source, sources[p.provider]);
    }
    assert.equal(data.prices.find(p => p.id === 'daytona-4090-preemptible').interruptible, true);
    assert.equal(data.prices.find(p => p.id === 'daytona-4090-ondemand').interruptible, false);
    assert.ok(!data.prices.some(p => p.provider === 'tierhive' || p.kind === 'vps'), 'the dated book excludes unverified USD VPS rates');
    return due;
}
module.exports = { assertBook };
