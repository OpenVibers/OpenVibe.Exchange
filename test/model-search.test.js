'use strict';
const assert = require('node:assert/strict');
const { createFakeAi } = require('./helpers/ai');
const { parseSearch, searchCatalog } = require('../server/model-search');

(async () => {
    const catalog = await createFakeAi().catalog();
    const fast = searchCatalog(catalog, [], parseSearch({ q: 'fast coder under $1' }));
    assert.ok(Array.isArray(fast));
    assert.ok(fast.length > 0, 'general chat offers can answer a coding task query');
    assert.ok(fast.every((r) => r.price.out <= 1));
    assert.ok(fast.every((r) => r.task_match && r.task_match.includes('not measured')));
    const provider = searchCatalog(catalog, [], parseSearch({ provider: 'DeepInfra', max_price: '0.5' }));
    assert.equal(provider.length, 1);
    assert.equal(provider[0].provider, 'DeepInfra');
    assert.equal(provider[0].price.out, 0.3);
    const vision = searchCatalog(catalog, [], parseSearch({ q: 'cheap vision model' }));
    assert.equal(vision.length, 0);
    assert.throws(() => parseSearch({ max_price: '-1' }), RangeError);

    // A down offer is dropped before filtering and ranking: it never matches a provider, price or speed filter, is
    // never the quoted offer, and a model whose every offer is down is not a result.
    const withDown = JSON.parse(JSON.stringify(catalog));
    const deepseek = withDown.models.find((m) => m.slug === 'deepseek/deepseek-chat');
    deepseek.offers.find((o) => o.provider === 'deepinfra').status = 'down';
    assert.equal(searchCatalog(withDown, [], parseSearch({ provider: 'DeepInfra' })).length, 0, 'a down provider is not a match');
    assert.equal(searchCatalog(withDown, [], parseSearch({ q: 'deepinfra' })).length, 0, 'a down provider name is not a search hit');
    assert.equal(searchCatalog(withDown, [], parseSearch({ provider: 'DeepInfra', max_price: '0.5' })).length, 0);
    const underCheap = searchCatalog(withDown, [], parseSearch({ max_price: '0.35' }));
    assert.ok(!underCheap.some((r) => r.model === 'deepseek/deepseek-chat'), 'only the down offer was under $0.35: no result');
    const quoted = searchCatalog(withDown, [], parseSearch({ q: 'deepseek' }));
    assert.equal(quoted.length, 1);
    assert.equal(quoted[0].provider, 'DeepSeek', 'the quote is the offer that answers, not the cheaper down one');
    assert.equal(quoted[0].price.out, 0.42);
    assert.equal(quoted[0].offers, 1);
    const fastDown = searchCatalog(withDown, [], parseSearch({ max_speed_ms: '450' }));
    assert.ok(fastDown.every((r) => r.speed.p50_ms <= 450));
    const qwen = withDown.models.find((m) => m.slug === 'qwen/qwen3-32b');
    qwen.offers[0].status = 'down';
    assert.equal(searchCatalog(withDown, [], parseSearch({ q: 'qwen' })).length, 0, 'a model with every offer down is not a result');
    process.stdout.write('model search passed\n');
})().catch((err) => { process.stderr.write(String(err.stack || err)); process.exitCode = 1; });
