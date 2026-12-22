'use strict';
// Exchange's search page with Exa's fields (AI #725; the owner, 12-04: "a way better search … everything [Exa] has"):
// what kind of page (chips), key passages and summaries (switches), a date range, phrases in and out, pages like a page,
// the goal, and yes-or-no questions decided from the sources. The form becomes the v2 request; the answer shows each
// result's passages and summary, the questions decided with how sure and their sources, and what the search was like.
const assert = require('assert');
const { v2Body, pageOf, decisionsOf, CATEGORIES } = require('../server/http/search');
const views = require('../server/views/search');

(async () => {
    let pass = 0;
    const ok = (m) => { pass++; console.log(`  ✓ ${m}`); };

    const b = v2Body({ q: 'lantern makers', depth: 'fast', category: 'research', highlights: 'true', summary: 'on', from: '2026-01-01', to: '2026-11-30',
        must: 'since 1932\n\nAlfama\n', mustnot: 'sponsored', similar: 'example.org/lisbon', objective: '  plan a workshop visit ', decide: 'Open on Sundays?\nIs entry free?' }, {});
    assert.deepStrictEqual(b, {
        q: 'lantern makers', depth: 'fast', limit: 10, from: '2026-01-01', category: 'research', highlights: true, summary: true, to: '2026-11-30',
        include_text: ['since 1932', 'Alfama'], exclude_text: ['sponsored'], similar_to: 'https://example.org/lisbon', objective: 'plan a workshop visit',
        decisions: { questions: { q1: { type: 'yes_no', instructions: 'Open on Sundays?' }, q2: { type: 'yes_no', instructions: 'Is entry free?' } } },
    });
    assert.deepStrictEqual(v2Body({ q: 'x', category: 'gossip', to: '2020-01-01', from: '2026-01-01', similar: 'http://plain.example.com' }, {}), { q: 'x', depth: 'fast', limit: 10 },
        'an unknown kind, an inverted date range (both ends dropped, never one-sided) and a page that is not https are left out');
    assert.strictEqual(pageOf('javascript:alert(1)'), null);
    assert.strictEqual(pageOf('localhost'), null);
    assert.strictEqual(decisionsOf(''), null);
    assert.strictEqual(Object.keys(decisionsOf(Array.from({ length: 14 }, (_, i) => `Q${i}?`).join('\n')).questions).length, 10, 'at most ten questions');
    assert.deepStrictEqual(CATEGORIES, views.CATEGORY_CHIPS.slice(1).map(([k]) => k), 'every category has its chip');
    ok('the form becomes the v2 request: a kind of page, passages, summaries, a date range, phrases, a page to match, the goal, questions');

    const out = {
        results: [
            { title: 'Lantern makers in Lisbon', url: 'https://example.org/lisbon', snippet: 's', engines: ['brave'], engine: 'brave', highlights: ['Five lantern makers open their workshops.', 'Tickets cost 5 euros.'], summary: 'Five workshops open to visitors this winter.' },
            { title: 'A paper', url: 'https://arxiv.org/abs/1', snippet: 'about lanterns', engines: ['openalex'], engine: 'openalex' },
        ],
        decisions: { answers: {
            q1: { type: 'yes_no', value: 'yes', confidence: 0.85, citations: [{ n: 1, title: 'Lantern makers in Lisbon', url: 'https://example.org/lisbon' }], reason: 'Source 1 lists Sunday hours.' },
            q2: { type: 'yes_no', value: 'unknown', confidence: 0.2, citations: [] },
        } },
        similar_to: { url: 'https://example.org/lisbon', title: 'Lantern makers in Lisbon' },
        queries: { asked: ['lantern makers'] },
        receipt: { engine: 'multi', depth: 'fast', category: 'research', cost_usd: 0.002, time_ms: 2100, engines: ['brave', 'openalex'], calls: [], steps: [{ step: 'decisions', status: 'ok', cost_usd: 0.002 }] },
    };
    const html = views.multiResults(out, [], { asked: 'Open on Sundays?\nIs entry free?' });
    assert.match(html, /<ul class="xs-hl"><li>Five lantern makers open their workshops\.<\/li><li>Tickets cost 5 euros\.<\/li><\/ul>/, 'the key passages');
    assert.match(html, /<p class="xs-sum">Five workshops open to visitors this winter\.<\/p>/, 'the summary');
    assert.match(html, /<p>about lanterns<\/p>/, 'a result without them keeps its snippet');
    assert.match(html, /<span class="xs-dec-q">Open on Sundays\?<\/span><span class="xs-dec-a is-yes">Yes<\/span>/, 'the question as asked, and its answer');
    assert.match(html, /--sure:85%/);
    assert.match(html, /Source 1 lists Sunday hours\./);
    assert.match(html, /<span class="xs-dec-a is-unknown">Not sure<\/span>/);
    assert.match(html, /Pages like <a href="https:\/\/example\.org\/lisbon"/);
    assert.match(html, /2 results from [^<]* · Papers/, 'the receipt names the kind of page');
    assert.match(html, /Decided the questions/);
    ok('each result shows its summary and key passages; the questions are decided with how sure and their sources');

    const page = views.searchPage({ engines: [], query: { kind: 'web', q: 'x', category: 'news', highlights: true, objective: 'a goal', decide: 'Is it open?' } });
    assert.match(page, /<fieldset class="xs-cats"[^>]*><legend class="ex-sr">What kind of page<\/legend>/);
    assert.match(page, /value="news" checked><span>News<\/span>/);
    assert.match(page, /name="highlights" value="true" role="switch" checked/);
    assert.match(page, /name="summary" value="true" role="switch">/);
    assert.match(page, /name="decide"[^>]*>Is it open\?<\/textarea>/);
    assert.match(page, /<summary>Filters<span class="ovk-count">2<\/span>/, 'the goal and the questions count as filters, so the panel opens');
    assert.ok(!/<select/.test(page.slice(page.indexOf('xs-cats'), page.indexOf('</fieldset>', page.indexOf('xs-cats')))), 'chips, not a native select');
    ok('the page offers the kinds of page as chips, the two switches, and keeps what was asked');

    console.log(`search exa page: ${pass} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
