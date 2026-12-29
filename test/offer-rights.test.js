'use strict';
// Plan 398: an offer OpenVibe has no resale agreement for is listed, never sold. AI calls every hosted API
// "first-party" (trust), so the resale standing is read from the offer's access; a missing or unknown access is
// "not verified", never allowed. Checked on every place that picks a price or a tier: the model page, the model
// rows (the live / and /models included), /why, Compare, the run estimate's price, the arena's rankings and its round picker, model search, the model
// directory and the judge panel.
//   node test/offer-rights.test.js
const assert = require('assert');
const { rightsOf, sellable } = require('../server/offer-rights');
const { modelPage, modelsPage, home, whyPage } = require('../server/views/exchange');
const arenaRoutes = require('../server/http/arena');
const { parseSearch, searchCatalog } = require('../server/model-search');
const { createCompare } = require('../server/compare');
const { priceOf, publicChoices, choicesFromView } = require('../server/http/estimate');
const { candidatesOf, pickPanel } = require('../server/detect/panel');
const { withLiveCatalog } = require('../server/model-directory');
const { rankingsPage } = require('../server/views/arena');
const platform = require('../server/views/platform');
const { selection } = require('../server/models-find');
const { boot } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const { createFakeBench } = require('./helpers/bench');

const offer = (provider, access, price, extra = {}) => ({
    provider, provider_name: provider, model: 'qwen3-max', id: `${provider}/qwen3-max@v1`, kind: 'chat', trust: 'first-party',
    ...(access === undefined ? {} : { access }), status: 'up', free: false,
    price: { in: price, out: price * 2, cached: null, per: '1M tokens', currency: 'USD' },
    speed: { p50_ms: 400, p95_ms: 900, ttft_ms: null }, uptime: 0.99, error_rate: 0, ...extra,
});
const model = (offers, slug = 'qwen/qwen3-max', name = 'Qwen3 Max') => ({ slug, canonical: slug, name, family: 'Qwen', kind: 'chat', type: 'chat', offers });

// 1. The standing, from access only. An error or an older AI that sends nothing is not permission.
for (const access of [undefined, null, '', 'UNVERIFIED', 'RESTRICTED', 'CUSTOMER_BYOK', 'own_deployment', 'yes']) {
    assert.strictEqual(sellable({ trust: 'first-party', access }), false, `access ${JSON.stringify(access)} is not sold`);
    assert.strictEqual(rightsOf({ trust: 'first-party', access }).tier, 'third-party', `access ${JSON.stringify(access)} is not first-party`);
}
assert.strictEqual(sellable(null), false, 'no offer is not sold');
assert.deepStrictEqual([rightsOf({ access: 'OWN_DEPLOYMENT' }).tier, rightsOf({ access: 'AUTHORIZED_WHOLESALE' }).tier, rightsOf({ trust: 'community' }).tier],
    ['first-party', 'authorized', 'community'], 'own, agreed and community capacity keep their tiers');
assert.ok([{ access: 'OWN_DEPLOYMENT' }, { access: 'AUTHORIZED_WHOLESALE' }, { trust: 'community' }].every(sellable), 'and are sold');

// 2. The model page: the cheaper unverified offer is marked, has no Try it, and does not set "cheapest".
const mixed = model([offer('dashscope', 'UNVERIFIED', 0.1), offer('deepinfra', 'AUTHORIZED_WHOLESALE', 0.5), offer('oldai', undefined, 0.05)]);
const page = modelPage({ model: mixed, viewer: null });
assert.match(page, /<dt>cheapest in, per M<\/dt><dd>\$0\.50<\/dd>/, 'the cheapest price is the one OpenVibe sells, not an unsold one');
assert.match(page, /Its id is <code>deepinfra\/qwen3-max@v1<\/code>/, 'the code panel names the sold offer, not the first one listed');
const rowOf = (name) => (page.split('<tr').find((r) => r.includes(`>${name}</a>`)) || '').split('</tr>')[0];
assert.match(rowOf('dashscope'), /Not sold here/, 'the unverified offer says it is not sold here');
assert.match(rowOf('oldai'), /Not sold here/, 'an offer with no access at all says so too');
assert.ok(!/>Try it</.test(rowOf('dashscope')) && !/>Try it</.test(rowOf('oldai')), 'no Try it on an offer OpenVibe may not sell');
assert.match(rowOf('deepinfra'), /class="ex-mini"[^>]*>Try it</, 'the agreed offer keeps its Try it');
assert.ok(!/Not sold here/.test(rowOf('deepinfra')), 'and is not marked');
assert.ok(!/is not sold here:/.test(page), 'one sellable offer: no not-sold notice');

// 3. A model with no sellable offer: said once, no Chat button, no Try it in its row.
const unsold = model([offer('dashscope', 'UNVERIFIED', 0.1)]);
const unsoldPage = modelPage({ model: unsold, viewer: null });
assert.match(unsoldPage, /<strong>Qwen3 Max is not sold here:<\/strong> no resale agreement is on file/, 'the page says the model is not sold here');
assert.ok(!/Chat with Qwen3 Max/.test(unsoldPage), 'no Chat button for a model OpenVibe may not sell');
assert.ok(!/cheapest in, per M/.test(unsoldPage), 'no cheapest price from an unsold offer');
const list = modelsPage({ catalog: { models: [unsold] } });
const row = list.split('<li class="ex-mrow">')[1] || '';
assert.match(row, /dashscope · not sold here/, 'the model row says not sold here, not "free capacity" or a price');
assert.ok(!/Try it/.test(row), 'and has no Try it');
const front = home({ catalog: { models: [unsold, model([offer('deepinfra', 'AUTHORIZED_WHOLESALE', 0.5)], 'qwen/qwen3-plus', 'Qwen3 Plus')] }, usage: {}, viewer: null });
assert.ok(!/\$0\.10/.test(front), 'the home page never prints the unsold price as a best price');

// 3b. The live / and /models rows (server/views/platform.js, the pages people open): the price is the cheapest sold
// one, and a model with no sold offer says so, with no price and no Try in Chat.
const livePlus = model([offer('dashscope', 'UNVERIFIED', 0.01), offer('deepinfra', 'AUTHORIZED_WHOLESALE', 0.5)], 'qwen/qwen3-plus', 'Qwen3 Plus');
// The name link may carry a title (the /models fixed columns put the quality hint there).
const liveRows = (html) => Object.fromEntries((html.match(/<li class="xm-row">[\s\S]*?<\/li>/g) || [])
    .map((li) => [(li.match(/<a href="\/models\/[^"]*"[^>]*>([^<]*)<\/a>/) || [])[1], li]));
for (const [where, html] of [['/', platform.home({ catalog: { models: [unsold, livePlus] }, usage: null, viewer: null })],
    ['/models', platform.modelsPage({ catalog: { models: [unsold, livePlus] } })]]) {
    const rows = liveRows(html);
    assert.ok(rows['Qwen3 Max'] && rows['Qwen3 Plus'], `${where}: both models are listed`);
    assert.match(rows['Qwen3 Plus'], /\$0\.5 \/ \$1</, `${where}: the row prints the sold price`);
    assert.ok(!/\$0\.01/.test(rows['Qwen3 Plus']), `${where}: never the cheaper unsold one`);
    assert.match(rows['Qwen3 Plus'], /Try in Chat/, `${where}: a sold model keeps Try in Chat`);
    assert.match(rows['Qwen3 Max'], /Not sold here/, `${where}: a model with no sold offer says so`);
    assert.ok(!/\$0\.1\b/.test(rows['Qwen3 Max']) && !/Try in Chat/.test(rows['Qwen3 Max']), `${where}: with no price and no Try in Chat`);
    assert.ok(!/Not sold here/.test(rows['Qwen3 Plus']), `${where}: the sold model is not marked`);
}
const cheapChip = platform.modelsPage({ catalog: { models: [model([offer('dashscope', 'UNVERIFIED', 0.1), offer('deepinfra', 'AUTHORIZED_WHOLESALE', 5)])] }, query: { price: 'low' } });
assert.ok(!(cheapChip.match(/<li class="xm-row">/g) || []).length, '/models?price=low: an unsold price does not put a model under $2');
// Main's #654 builds /models from one selection (server/models-find.js): its quoted offer, its sort, its provider
// choices and its filters follow the same rule.
const picked = selection({ models: [unsold, livePlus] }, null, {});
assert.deepStrictEqual([picked.up.map((m) => m.name), picked.listed.map((m) => m.name), picked.count], [['Qwen3 Plus'], ['Qwen3 Max'], 2],
    'selection: an up model with no sold offer is still listed, apart from what is callable now');
assert.strictEqual(picked.searchMeta.get('qwen/qwen3-plus').offer.provider, 'deepinfra', 'selection: the quoted offer is the sold one, not the cheaper unsold one');
assert.ok(!picked.searchMeta.has('qwen/qwen3-max'), 'selection: a model with no sold offer gets no quote');
assert.deepStrictEqual(picked.spec.fields[0].options.map((o) => o.value), ['deepinfra'], 'selection: a provider OpenVibe may not sell is no filter choice');
const byPrice = selection({ models: [model([offer('dashscope', 'UNVERIFIED', 0.01), offer('deepinfra', 'AUTHORIZED_WHOLESALE', 3)], 'qwen/qwen3-a', 'Qwen3 A'),
    model([offer('together', 'OWN_DEPLOYMENT', 1)], 'qwen/qwen3-b', 'Qwen3 B')] }, null, { sort: 'price' });
assert.deepStrictEqual(byPrice.up.map((m) => m.name), ['Qwen3 B', 'Qwen3 A'], 'selection: "cheapest" sorts by the sold price, never an unsold one');
assert.deepStrictEqual(selection({ models: [unsold, livePlus] }, null, { q: 'max' }).listed.map((m) => m.name), ['Qwen3 Max'], 'selection: a name search still lists the unsold model');
// Review of 0d58a4db, point 3: the listed model is found by the same words as a sold one ("Qwen Max" finds Qwen3 Max,
// as model-search.js does), and it is never counted under "Callable now", where every row has Try in Chat.
for (const q of ['Qwen Max', 'max qwen', 'QWEN3']) {
    const hit = selection({ models: [unsold, livePlus] }, null, { q });
    assert.deepStrictEqual(hit.listed.map((m) => m.name), ['Qwen3 Max'], `selection: "${q}" finds the unsold Qwen3 Max by its words`);
    assert.ok(!hit.up.some((m) => m.name === 'Qwen3 Max'), `selection: "${q}" does not count it as callable now`);
}
assert.deepStrictEqual(selection({ models: [unsold, livePlus] }, null, { q: 'Qwen Plus' }).listed, [], 'selection: a word it lacks still misses');
assert.deepStrictEqual(selection({ models: [unsold, livePlus] }, null, { q: 'qwen under $5' }).listed, [], 'selection: an inline price ceiling never matches a model with no sold price');
assert.deepStrictEqual(selection({ models: [unsold, livePlus] }, null, { status: 'available' }).listed, [], 'selection: "Callable now" leaves the listed model out');
assert.deepStrictEqual(selection({ models: [unsold, livePlus] }, null, { status: 'unavailable' }).listed.map((m) => m.name), ['Qwen3 Max'], 'selection: "Not callable now" includes it');
{
    const page = platform.modelsPage({ catalog: { models: [unsold, livePlus] } });
    assert.match(page, /Callable now <span>1<\/span>/, '/models: only the sold model is counted as callable now');
    assert.match(page, /Listed, not sold here <span>1<\/span>/, '/models: the unsold model is counted apart');
    const callable = page.slice(page.indexOf('aria-label="Callable models"'), page.indexOf('aria-label="Listed, not sold here"'));
    assert.ok(callable.includes('Qwen3 Plus') && !callable.includes('>Qwen3 Max<'), '/models: the callable section holds only the sold model');
    const searched = platform.modelsPage({ catalog: { models: [unsold, livePlus] }, query: { q: 'Qwen Max' } });
    assert.match(liveRows(searched)['Qwen3 Max'] || '', /Not sold here/, '/models?q=Qwen Max lists Qwen3 Max, marked not sold here');
}
assert.deepStrictEqual(selection({ models: [unsold, livePlus] }, null, { provider: 'dashscope' }).up, [], 'selection: an unsold provider matches nothing');
assert.deepStrictEqual(selection({ models: [unsold, livePlus] }, null, { max_price: '100' }).up.map((m) => m.name), ['Qwen3 Plus'], 'selection: a price filter never matches an unsold price');
// The row itself never quotes a search match that points at an unsold offer (server/views/platform.js table).
const unsoldMatch = livePlus.offers[0];
const quoted = platform.table([livePlus], new Map([['qwen/qwen3-plus', { model: 'qwen/qwen3-plus', offer: unsoldMatch, provider: 'dashscope', price: unsoldMatch.price, speed: unsoldMatch.speed, uptime: 0.99 }]]));
assert.ok(!/\$0\.01/.test(quoted), 'the row never quotes an unsold matched offer');

// 4. The twin paths: the estimate's price, the judge panel, the directory and the arena take only a sellable offer.
assert.deepStrictEqual(priceOf('credits', null, mixed), { in: 0.5, out: 1 }, 'the estimate prices the agreed offer, not the unsold one');
assert.strictEqual(priceOf('credits', null, unsold), null, 'and nothing when none is sold');
// Main's #547 puts the allowance choice on the exact artifact that is free now: that artifact must be one OpenVibe sells.
const freeNowOf = (provider, access) => offer(provider, access, 0.2, { free_tier: true, free_now: true, uptime_24h: 0.99 });
const allowanceOf = (m) => publicChoices({ models: [m] }).filter((c) => c.rung === 'allowance').map((c) => c.id);
assert.deepStrictEqual(allowanceOf(model([freeNowOf('dashscope', 'UNVERIFIED')])), [], 'the estimate never runs an unsold artifact on the allowance');
assert.deepStrictEqual(allowanceOf(model([freeNowOf('dashscope', 'UNVERIFIED'), freeNowOf('deepinfra', 'AUTHORIZED_WHOLESALE')])),
    ['deepinfra/qwen3-max@v1'], 'the allowance choice names the free artifact OpenVibe sells');
// Review of 0d58a4db, point 2: a person's own key pays the provider, so its price is the provider's rate, sold here
// or not; AI's price_estimate_usd: 0 on a key choice never makes it free.
const keyView = { options: { keys: [{ model: 'qwen/qwen3-max', source: 'keys', name: 'Qwen3 Max', price_estimate_usd: 0 }] } };
const [keyChoice] = choicesFromView(keyView, { models: [unsold] });
assert.deepStrictEqual([keyChoice.rung, keyChoice.price, keyChoice.available], ['key', { in: 0.1, out: 0.2 }, true], 'a key keeps the provider rate of an unsold offer');
assert.deepStrictEqual(priceOf('key', { price_estimate_usd: 0 }, model([offer('dashscope', 'UNVERIFIED', 1)])), { in: 1, out: 2 }, 'a key on the sole unverified $1/$2 offer is $1/$2, not $0/$0');
assert.deepStrictEqual(priceOf('key', { price_estimate_usd: 0 }, mixed), { in: 0.05, out: 0.1 }, 'a key takes the cheapest provider rate, as on main');
assert.strictEqual(priceOf('key', { price_estimate_usd: 0 }, null), null, 'a key with no known rate has no price, never $0');
const [unpricedKey] = choicesFromView({ options: { keys: [{ model: 'nowhere/model', source: 'keys', price_estimate_usd: 0 }] } }, { models: [] });
assert.strictEqual(unpricedKey.available, false, 'and is passed over, not ranked as free');
assert.strictEqual(priceOf('credits', null, model([offer('dashscope', 'UNVERIFIED', 1)])), null, 'a managed run still never prices an unsold offer');
assert.deepStrictEqual(candidatesOf({ models: [unsold] }), [], 'a judge is never a model OpenVibe may not sell');
// Review of 0d58a4db, point 5: an operator-named judge the catalogue lists with no sold offer is skipped, not retried
// by id (it would only fail as "did not answer"); a name the catalogue does not list is still routed by id.
const judgeCatalog = { models: [model([offer('dashscope', 'UNVERIFIED', 0.1)], 'openai/gpt-5-mini', 'GPT-5 mini'),
    model([offer('deepinfra', 'AUTHORIZED_WHOLESALE', 0.5)], 'anthropic/claude-haiku', 'Claude Haiku')] };
for (const name of ['openai/gpt-5-mini', 'gpt-5-mini', 'dashscope/qwen3-max@v1']) {
    assert.ok(!pickPanel(judgeCatalog, { wanted: [name] }).some((j) => j.modelId === name || j.slug === name), `a named unsold judge "${name}" is never on the panel`);
}
assert.deepStrictEqual(pickPanel(judgeCatalog, { wanted: ['openai/gpt-5-mini'] }).map((j) => j.modelId), ['deepinfra/qwen3-max@v1'], 'the automatic panel stands in for a named unsold judge');
assert.deepStrictEqual(pickPanel(judgeCatalog, { wanted: ['openai/gpt-5-mini', 'anthropic/claude-haiku', 'meta/muse-spark-1.3'] }).map((j) => j.modelId),
    ['deepinfra/qwen3-max@v1', 'meta/muse-spark-1.3'], 'a named sold judge and an unlisted one stay as named');
assert.strictEqual(candidatesOf({ models: [mixed] })[0].modelId, 'deepinfra/qwen3-max@v1', 'the judge runs on the agreed offer');
assert.strictEqual(withLiveCatalog([], [mixed])[0].price.input_per_million, 0.5, 'the directory price is the sold one');
assert.strictEqual(withLiveCatalog([], [unsold])[0].price.input_per_million, null, 'and none when nothing is sold');
const players = arenaRoutes.candidatesOf({ models: [mixed, unsold] });
assert.deepStrictEqual(players.map((p) => p.modelId), ['deepinfra/qwen3-max@v1'], 'an arena round plays only a sold offer, and never a model with none');
const found = searchCatalog({ models: [mixed, model([offer('dashscope', 'UNVERIFIED', 0.1)], 'qwen/qwen3-lite', 'Qwen3 Lite')] }, [], parseSearch({ q: 'qwen' }));
assert.deepStrictEqual(found.map((r) => [r.model, r.provider, r.offers]), [['qwen/qwen3-max', 'deepinfra', 1]], 'model search finds only what OpenVibe sells');
const why = whyPage({ catalog: { models: [mixed] } });
assert.ok(why.includes('deepinfra') && !why.includes('dashscope') && !why.includes('oldai'), '/why shows only sold offers as what the router chooses between');

// 3c. Both rules at once (main's #502 drops an offer that is down; this rule drops one OpenVibe may not sell): an offer
// to call answers now AND may be sold. A sold offer that is down and an unsold one that is up leave nothing to call.
const downSold = offer('deepinfra', 'AUTHORIZED_WHOLESALE', 0.5, { status: 'down' });
const upUnsold = offer('dashscope', 'UNVERIFIED', 0.1);
const neither = model([downSold, upUnsold], 'qwen/qwen3-neither', 'Qwen3 Neither');
const neitherPage = modelPage({ model: neither, viewer: null });
assert.ok(!/Chat with Qwen3 Neither/.test(neitherPage), 'model page: no Chat button when the sold offer is down and the up one is not sold');
const pinned = modelPage({ model: model([downSold, upUnsold, offer('together', 'OWN_DEPLOYMENT', 0.7)]), viewer: null });
assert.match(pinned, /Its id is <code>together\/qwen3-max@v1<\/code>/, 'the code panel names the offer that is up and sold, not the down sold one or the up unsold one');
const neitherRow = modelsPage({ catalog: { models: [neither] } }).split('<li class="ex-mrow">')[1] || '';
assert.match(neitherRow, /dashscope · not sold here/, 'agent /models row: the up offer is said to be not sold here');
assert.ok(!/Try it/.test(neitherRow), 'agent /models row: no Try it when nothing up may be sold');
const liveNeither = liveRows(platform.modelsPage({ catalog: { models: [neither, model([upUnsold], 'qwen/qwen3-lone', 'Qwen3 Lone')] } }));
assert.ok(liveNeither['Qwen3 Neither'], '/models lists the model');
assert.match(liveNeither['Qwen3 Neither'], /Not sold here/, '/models: up but not sold says Not sold here');
assert.ok(!/Try in Chat/.test(liveNeither['Qwen3 Neither']), '/models: no Try in Chat when the only sold offer is down');
assert.ok(!/Price unknown/.test(liveNeither['Qwen3 Lone'] || '') && /Not sold here/.test(liveNeither['Qwen3 Lone'] || ''), '/models: an unsold offer is "Not sold here", never "Price unknown"');
assert.deepStrictEqual(searchCatalog({ models: [model([upUnsold, offer('deepinfra', 'AUTHORIZED_WHOLESALE', 0.5)])] }, [], parseSearch({ q: 'dashscope' })), [],
    'search: an unsold provider is no hit, as a down one is not (the row would show another offer)');
const bothBoard = { rows: [{ subject: 'qwen/qwen3-neither', elo: 1100, games: 5, win_rate: 0.5 }, { subject: 'qwen/qwen3-gone', elo: 1050, games: 5, win_rate: 0.5 }] };
const bothRanks = rankingsPage({ catalog: { models: [neither, model([downSold], 'qwen/qwen3-gone', 'Qwen3 Gone')] }, usage: {}, board: bothBoard, category: 'all', sort: '', categories: ['all'] });
const rankRow = (name) => (bothRanks.split('<tr').find((r) => r.includes(`<b>${name}</b>`)) || '').split('</tr>')[0];
assert.match(rankRow('Qwen3 Neither'), /not sold here/, 'rankings: up but not sold says not sold here');
assert.match(rankRow('Qwen3 Gone'), /Unavailable/, 'rankings: a sold offer that is down is Unavailable');
assert.ok(!/free capacity|not sold here/.test(rankRow('Qwen3 Gone')), 'rankings: never free capacity, and not "not sold here" for a sold model that is down');

(async () => {
    // 5. Compare: an unverified hosted API is third-party, marked not sellable, and never the model's price.
    const compare = createCompare({ ai: { catalog: async () => ({ generated_at: '2026-12-23T00:00:00Z', models: [mixed] }) }, bench: { board: async () => ({ rows: [] }) } });
    const out = await compare.methods.model('qwen/qwen3-max');
    const by = Object.fromEntries(out.offers.map((o) => [o.provider, o]));
    assert.deepStrictEqual([by.dashscope.tier, by.dashscope.sellable], ['third-party', false], 'Compare: an unverified offer is not first-party');
    assert.deepStrictEqual([by.oldai.tier, by.oldai.sellable], ['third-party', false], 'Compare: no access is not first-party either');
    assert.deepStrictEqual([by.deepinfra.tier, by.deepinfra.sellable], ['authorized', true], 'Compare: the agreed offer is authorized');
    assert.strictEqual(out.model.price.in, 0.5, 'Compare: the model price is the sold one');
    assert.deepStrictEqual([out.model.tiers['first-party'], out.model.tiers.other], [0, 2], 'Compare: the tier counts follow access');
    // A model whose priced offers are all unsold has no price, and the reason says why, not that nothing is priced.
    const unsoldCompare = createCompare({ ai: { catalog: async () => ({ generated_at: '2026-12-23T00:00:00Z', models: [unsold] }) }, bench: { board: async () => ({ rows: [] }) } });
    const lone = (await unsoldCompare.methods.model('qwen/qwen3-max')).model;
    assert.deepStrictEqual([lone.price.available, lone.priced_offers], [false, 1], 'Compare: no sold price, one priced offer');
    assert.match(lone.price.reason, /may sell/, 'Compare: the reason names the resale standing');
    assert.ok(!/^No offer has a per-token price/.test(lone.price.reason), 'Compare: never "no offer has a per-token price" beside a priced offer');

    // The rankings print the cheapest sold price beside a model, and "not sold here" (never "free capacity") without one.
    const board = { rows: [{ subject: 'qwen/qwen3-max', elo: 1100, games: 5, win_rate: 0.5 }, { subject: 'qwen/qwen3-lite', elo: 1050, games: 5, win_rate: 0.5 }] };
    const ranks = rankingsPage({ catalog: { models: [mixed, model([offer('dashscope', 'UNVERIFIED', 0.1)], 'qwen/qwen3-lite', 'Qwen3 Lite')] }, usage: {}, board, category: 'all', sort: '', categories: ['all'] });
    assert.match(ranks, /\$1\.00<\/b> out · \$0\.50 in/, 'the rankings print the sold price');
    assert.ok(!/\$0\.20<\/b> out/.test(ranks), 'never the unsold one');
    assert.match(ranks, /not sold here/, 'a model with no sold offer says so');
    assert.ok(!/free capacity/.test(ranks), 'and is not called free capacity');
    // 6. The running app: Compare's price book marks the unsold offer and not the agreed one.
    const ai = createFakeAi();
    ai.catalogData.models.push(mixed);
    // Point 2 on the running route: the person's key on the sole unverified $1/$2 offer.
    ai.catalogData.models.push(model([offer('dashscope', 'UNVERIFIED', 1)], 'qwen/qwen3-keyed', 'Qwen3 Keyed'));
    ai.meRequest = async () => ({ options: { keys: [{ model: 'qwen/qwen3-keyed', source: 'keys', name: 'Qwen3 Keyed', price_estimate_usd: 0 }] } });
    const t = await boot({ ai, bench: createFakeBench() });
    try {
        const user = t.network.addUser('offer-rights-key');
        const blueprintOf = (brain) => ({
            id: 'bp_offer_rights_key', version: 1, state: 'draft', name: 'Key estimate', summary: 'One run on a person’s own key.',
            author: { type: 'user', id: 'usr_01JD8C4QJ7Z3K9W2X5V6N1M0PB' }, visibility: 'private',
            brain: { pick: 'auto', rungs: ['key'], ...brain }, knows: { instructions: 'Answer the question in one paragraph.' },
        });
        const keyed = await t.get('/api/v1/estimate', { as: user, json: { blueprint: blueprintOf(), turns: 1 } });
        assert.strictEqual(keyed.status, 200, keyed.text);
        assert.deepStrictEqual([keyed.json().usd_per_run, keyed.json().cheapest && keyed.json().cheapest.rung, keyed.json().free_on], [0.0036, 'key', []],
            'estimate: the key run costs the provider rate (2,000 in at $1 + 800 out at $2), never a free run');
        const capped = await t.get('/api/v1/estimate', { as: user, json: { blueprint: blueprintOf({ max_usd_per_m: 1.5 }), turns: 1 } });
        assert.strictEqual(capped.status, 200, capped.text);
        assert.strictEqual(capped.json().cheapest, null, 'estimate: a $2 out key is above a $1.50 ceiling, never picked as free');
        const book = await t.get('/models/qwen/qwen3-max', { headers: { 'x-forwarded-host': 'openvibe.compare' } });
        assert.strictEqual(book.status, 200, 'the Compare model page answers');
        const bookRow = (name) => (book.text.split('<tr').find((r) => r.includes(`<b>${name}</b>`)) || '').split('</tr>')[0];
        assert.match(bookRow('dashscope'), /not sold here/, 'Compare: the price book marks the unverified offer');
        assert.ok(!/not sold here/.test(bookRow('deepinfra')), 'Compare: and not the agreed one');
    } finally { await t.close(); }
    process.stdout.write('offer rights: an offer with no resale agreement is listed, never sold, never cheapest, never first-party: passed\n');
})().catch((err) => { process.stderr.write(`${(err && err.stack) || err}\n`); process.exit(1); });
