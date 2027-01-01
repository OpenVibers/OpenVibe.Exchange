'use strict';
// The look-boot script Exchange's pages send, run as the page runs it (no browser: a stub document, address, history
// and localStorage). The script is taken from renderPage's own <head>, so what is tested is what is sent.
//   - a carried look (?ov_look=) counts only from a catalogued OpenVibe site or a subdomain of one; from anywhere else
//     (openvibe.ai, another openvibe.* name, a lookalike, no referrer) it is taken off the address before
//     theme-loader.js can adopt it, and the saved paint is painted;
//   - only theme-loader.js's paint attributes are set (never data-ov-service or another data-ov-* a link names);
//   - each stamp is compared the way theme-loader.js's adoptLook compares it, separately: a carried theme newer
//     than the theme here paints at boot even when the display here is newer (and the other way round), with the
//     newer side's half of the paint and this browser's half for the other, so the first paint is the settled look;
//   - the whole synchronous head (this script, then Shared's theme-first.js, which repaints from ?ov_look=) ends on that
//     same look, and the link theme-loader.js then adopts carries the same stamps, ids and display as before.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const layout = require('../server/render/layout');
const { KEYS } = require('openvibe-shared/look-boot');

const doc = layout.renderPage({ config: { baseUrl: 'https://openvibe.exchange' }, title: 'Models', path: '/', body: '<p>x</p>' });
const scripts = [...doc.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.includes('ov_look='));
assert.strictEqual(scripts.length, 1, 'the head carries one look-boot script');
const BOOT = new vm.Script(scripts[0]);

const DAY = 86400000;
const NOW = Date.now();   // one clock for every stamp below, so a tie between two stamps is a tie
const colours = (accent, bg) => KEYS.map((k) => (k === '--accent' ? accent : k === '--bg-primary' ? bg : ''));
const SAVED = { k: colours('#4455ff', '#101020'), a: { 'data-theme': 'midnight', 'data-theme-mode': 'dark', 'data-ov-colors': 'cb-safe' }, ts: '1.12', u: 0, at: NOW - DAY };
const token = (rec) => Buffer.from(JSON.stringify(rec)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const look = ({ ta = 0, da = 0, ts = '', a = { 'data-theme': 'forest', 'data-theme-mode': 'dark', 'data-ov-colors': 'default' } } = {}) =>
    token({ v: 1, d: {}, da, t: 'forest', c: 0, ta, p: { k: colours('#3fae6a', '#0f1a14'), a, ts, u: 0, at: Date.now() } });

/**
 * Runs the boot on https://openvibe.exchange/models?<query>, arriving from `referrer`, with `storage` in localStorage;
 * `scripts` are the synchronous head's painters in the order the page runs them (by default the boot alone).
 */
function boot({ query = '', referrer = '', storage = {}, scripts: run = [BOOT] } = {}) {
    const props = {}, attrs = { 'data-ov-service': 'exchange' }, style = { setProperty: (k, v) => { props[k] = v; } };
    let href = `https://openvibe.exchange/models${query ? `?${query}` : ''}`;
    const location = { get href() { return href; }, get search() { return new URL(href).search; } };
    const history = { state: null, replaceState: (_s, _t, url) => { href = new URL(url, href).href; } };
    const store = Object.fromEntries(Object.entries(storage).map(([k, v]) => [k, JSON.stringify(v)]));
    const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
    const documentElement = { style, setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] ?? null };
    const head = { appendChild: () => {} };
    const document = { documentElement, referrer, head, currentScript: null, querySelector: () => null, getElementById: () => null, createElement: () => ({ setAttribute: () => {} }) };
    const context = vm.createContext({ document, location, history, localStorage, URL, atob, btoa, addEventListener: () => {}, matchMedia: () => ({ matches: false }) });
    context.window = context;
    const before = new Set(Object.keys(context));
    for (const script of run) script.runInContext(context);
    const leaked = Object.keys(context).filter((k) => !before.has(k) && k !== '__ovQuietReveal');
    return { accent: props['--accent'] || null, bg: props['--bg-primary'] || null, attrs, href, ground: style.background || null, ts: props['--ov-text-scale'] || null, leaked };
}
const CARRIED = { accent: '#3fae6a', bg: '#0f1a14' };
const OWN = { accent: '#4455ff', bg: '#101020' };
const paint = (r) => ({ accent: r.accent, bg: r.bg });

// 1. Who may carry a look: the catalogue's sites and their subdomains.
for (const from of ['https://openvibe.live/', 'https://ai.openvibe.services/models', 'https://openre.stream/', 'https://search.openvibe.network/?q=x', 'https://git.openvibe.codes/']) {
    const r = boot({ query: `ov_look=${look()}`, referrer: from });
    assert.deepStrictEqual(paint(r), CARRIED, `a look carried from ${from} paints on a first visit`);
    assert.ok(r.href.includes('ov_look='), `${from}: the address keeps ?ov_look= for theme-loader.js to adopt`);
}
for (const from of ['https://openvibe.ai/', 'https://openvibe.xyz/', 'https://www.openvibe.ai/', 'https://openvibe.live.evil.example/', 'https://evilopenvibe.live/', 'https://example.com/', '']) {
    const first = boot({ query: `a=1&ov_look=${look()}&b=2`, referrer: from });
    assert.deepStrictEqual(paint(first), { accent: null, bg: null }, `${from || 'no referrer'}: its look does not paint on a first visit`);
    assert.strictEqual(first.attrs['data-theme'], undefined, `${from || 'no referrer'}: nor its attributes`);
    assert.strictEqual(first.href, 'https://openvibe.exchange/models?a=1&b=2', `${from || 'no referrer'}: ?ov_look= is off the address before theme-loader.js reads it`);
    const back = boot({ query: `ov_look=${look({ ta: Date.now() })}`, referrer: from, storage: { ov_paint: SAVED } });
    assert.deepStrictEqual(paint(back), OWN, `${from || 'no referrer'}: the visitor's saved paint is painted instead`);
}

// 2. Which attributes: theme-loader.js's paint attributes only.
{
    const r = boot({ query: `ov_look=${look({ a: { 'data-theme': 'forest', 'data-ov-service': 'billing', 'data-ov-anything': 'x', 'data-theme-mode': 'light', 'data-ov-oled': 'on' } })}`, referrer: 'https://openvibe.live/' });
    assert.strictEqual(r.attrs['data-ov-service'], 'exchange', 'a carried look cannot change which site this page says it is');
    assert.strictEqual(r.attrs['data-ov-anything'], undefined, 'nor set another data-ov-* attribute');
    assert.deepStrictEqual([r.attrs['data-theme'], r.attrs['data-theme-mode'], r.attrs['data-ov-oled']], ['forest', 'light', 'on'], 'the paint attributes still apply');
}

// 3. Freshness: each stamp compared separately, as theme-loader.js's adoptLook compares them.
{
    const now = NOW;
    const here = (themeAt, displayAt) => ({ ov_paint: SAVED, ov_theme: { id: 'midnight', at: themeAt }, ...(displayAt ? { ov_display: { scheme: 'auto', at: displayAt } } : {}) });
    const from = 'https://openvibe.live/';
    assert.deepStrictEqual(paint(boot({ query: `ov_look=${look({ ta: now - 7 * DAY })}`, referrer: from, storage: here(now - DAY) })), OWN,
        'an old link does not paint over a newer theme chosen here');
    {   // The reported fault: theme newer than the theme here, display older than the display here (Auto, cb-safe).
        // theme-loader.js adopts the carried theme (ta > themeAt()) a moment after boot, so boot paints that theme
        // at once, with this browser's display half, instead of refusing it and flashing twice.
        const r = boot({ query: `ov_look=${look({ ta: now, da: now - 7 * DAY, ts: '1.25' })}`, referrer: from, storage: here(now - DAY, now - DAY) });
        assert.deepStrictEqual(paint(r), CARRIED, 'a carried theme newer than the theme here paints at boot even when the display here is newer');
        assert.strictEqual(r.attrs['data-theme'], 'forest', 'and its theme attribute');
        assert.strictEqual(r.attrs['data-ov-colors'], 'cb-safe', 'with the display chosen here, which theme-loader.js keeps');
        assert.strictEqual(r.ts, '1.12', 'and the text scale chosen here');
        assert.deepStrictEqual(r.leaked, [], 'and the script leaves no global behind (ta, da, lt, ld, T, D are its own)');
    }
    {   // The other way round: display newer than the display here, theme older than the theme here.
        const r = boot({ query: `ov_look=${look({ ta: now - 7 * DAY, da: now, ts: '1.25' })}`, referrer: from, storage: here(now - DAY, now - DAY) });
        assert.deepStrictEqual(paint(r), OWN, 'a carried display newer than the display here paints at boot even when the theme here is newer');
        assert.strictEqual(r.attrs['data-theme'], 'midnight', 'with the theme chosen here, which theme-loader.js keeps');
        assert.strictEqual(r.attrs['data-ov-colors'], 'default', 'and the carried display colours');
        assert.strictEqual(r.ts, '1.25', 'and the carried text scale');
    }
    assert.deepStrictEqual(paint(boot({ query: `ov_look=${look({ ta: now - DAY })}`, referrer: from, storage: here(now - DAY) })), OWN,
        'the same choice: what this browser last painted here');
    assert.deepStrictEqual(paint(boot({ query: `ov_look=${look({ ta: now + 365 * DAY })}`, referrer: from, storage: here(now + 30000) })), OWN,
        'a stamp from the future counts as now, as theme-loader.js counts it');
    assert.deepStrictEqual(paint(boot({ query: `ov_look=${look({ ta: now - 1000 })}`, referrer: from, storage: here(now - DAY) })), CARRIED,
        'a look chosen elsewhere after the choice here paints');
    assert.deepStrictEqual(paint(boot({ query: `ov_look=${look()}`, referrer: from, storage: here(0) })), OWN,
        'a returning visitor who never chose: what was painted here, not a look with no stamp');
}

// 4. The whole synchronous head (look-boot::whole-head): the page's own look-boot, then Shared's theme-first.js, which
// reads ?ov_look= again and used to repaint the link's own record (1.25, the carried colours) over the merged one.
{
    const at = (re) => doc.search(re);
    const bootAt = doc.indexOf(scripts[0]), firstAt = at(/<script src="[^"]*theme-first\.js[^"]*"><\/script>/);
    assert.ok(bootAt > 0 && firstAt > bootAt, 'the head runs look-boot, then theme-first.js');
    const sync = [...doc.matchAll(/<script(?![^>]*\b(?:defer|async)\b)[^>]*>/g)].map((t) => t.index).filter((i) => i > firstAt);
    const later = sync.map((i) => doc.slice(i, doc.indexOf('>', i))).filter((t) => /theme|look/.test(t));
    assert.deepStrictEqual(later, [], 'no later synchronous painter in the head');
    const FIRST = new vm.Script(fs.readFileSync(require.resolve('openvibe-shared/theme-first'), 'utf8'));
    const whole = { scripts: [BOOT, FIRST] };
    const now = NOW, from = 'https://openvibe.live/';
    const here = { ov_paint: SAVED, ov_theme: { id: 'midnight', at: now - DAY }, ov_display: { scheme: 'manual', text: '112', colors: 'cb-safe', at: now - DAY } };
    const carried = (o) => `ov_look=${look({ ...o, a: { 'data-theme': 'forest', 'data-theme-mode': 'dark', 'data-ov-colors': 'default', 'data-ov-text': '125' } })}`;
    const read = (href) => JSON.parse(Buffer.from(new URL(href).searchParams.get('ov_look').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
    {   // Newer carried theme, display 112 chosen here later than the link's: Forest with 1.12 throughout.
        const query = carried({ ta: now, da: now - 7 * DAY, ts: '1.25' });
        const r = boot({ query, referrer: from, storage: here, ...whole });
        assert.deepStrictEqual(paint(r), CARRIED, 'whole head: the carried Forest theme');
        assert.strictEqual(r.attrs['data-theme'], 'forest', 'whole head: its theme attribute');
        assert.strictEqual(r.ts, '1.12', 'whole head: the text scale chosen here, not the link\'s 1.25');
        assert.strictEqual(r.attrs['data-ov-text'], undefined, 'whole head: nor the link\'s text attribute');
        assert.strictEqual(r.attrs['data-ov-colors'], 'cb-safe', 'whole head: the display colours chosen here');
        const sent = read(`https://x.example/?${query}`), kept = read(r.href);
        for (const k of ['v', 't', 'c', 'ta', 'da']) assert.deepStrictEqual(kept[k], sent[k], `theme-loader.js still reads the link's ${k}`);
        assert.deepStrictEqual(kept.p.k, sent.p.k, 'and the carried theme\'s colours, which it adopts');
        assert.strictEqual(kept.d, undefined, 'and no display it would refuse (da older than the display here)');
        assert.strictEqual(r.attrs['data-ov-service'], 'exchange', 'whole head: the page still says which site it is');
    }
    {   // Newer carried display, older carried theme: this browser's Midnight with the link's 1.25 throughout.
        const query = carried({ ta: now - 7 * DAY, da: now, ts: '1.25' });
        const r = boot({ query, referrer: from, storage: here, ...whole });
        assert.deepStrictEqual(paint(r), OWN, 'whole head: the theme chosen here');
        assert.strictEqual(r.attrs['data-theme'], 'midnight', 'whole head: its theme attribute');
        assert.strictEqual(r.ts, '1.25', 'whole head: the carried text scale, which theme-loader.js adopts');
        assert.strictEqual(r.attrs['data-ov-colors'], 'default', 'whole head: the carried display colours');
        assert.deepStrictEqual(read(r.href).d, read(`https://x.example/?${query}`).d, 'the carried display stays for theme-loader.js to adopt');
    }
    {   // An old link: both halves chosen here later. What this browser painted here, throughout.
        const r = boot({ query: carried({ ta: now - 7 * DAY, da: now - 7 * DAY, ts: '1.25' }), referrer: from, storage: here, ...whole });
        assert.deepStrictEqual([paint(r), r.attrs['data-theme'], r.ts], [OWN, 'midnight', '1.12'], 'whole head: an old link leaves the saved look on screen');
    }
    {   // A link from outside the catalogue: theme-first.js finds no ?ov_look= and paints the saved look too.
        const r = boot({ query: carried({ ta: now, da: now, ts: '1.25' }), referrer: 'https://openvibe.ai/', storage: here, ...whole });
        assert.deepStrictEqual([paint(r), r.attrs['data-theme'], r.ts], [OWN, 'midnight', '1.12'], 'whole head: an uncatalogued site\'s look never paints');
    }
    {   // look-boot::whole-head-no-paint: no ov_paint (cleared, or theme-loader.js's deferred paint cache never ran), the
        // display chosen here (112, cb-safe) newer than the link's, a newer carried Forest. theme-loader.js keeps this
        // browser's display (ov_display), so the head paints it too, not the link's 1.25.
        const { ov_paint: _saved, ...noPaint } = here;
        const query = carried({ ta: now, da: now - 7 * DAY, ts: '1.25' });
        const stale = (at) => ({ ...here, ov_paint: { ...SAVED, ts: '1.25', a: { ...SAVED.a, 'data-ov-text': '125', 'data-ov-colors': 'default' }, at } });
        for (const [name, storage] of [['no saved paint', noPaint], ['a saved paint older than the display chosen here', stale(now - 2 * DAY)],
            ['a saved paint 1 ms older than the display chosen here', stale(now - DAY - 1)]]) {
            for (const [how, run] of [['boot', {}], ['whole head', whole]]) {
                const r = boot({ query, referrer: from, storage, ...run });
                assert.deepStrictEqual([paint(r), r.attrs['data-theme']], [CARRIED, 'forest'], `${how}, ${name}: the carried Forest theme`);
                assert.strictEqual(r.ts, '1.12', `${how}, ${name}: the text scale in ov_display, not the link's or the old paint's 1.25`);
                assert.strictEqual(r.attrs['data-ov-text'], '112', `${how}, ${name}: and its text attribute`);
                assert.strictEqual(r.attrs['data-ov-colors'], 'cb-safe', `${how}, ${name}: the display colours in ov_display`);
                assert.strictEqual(read(r.href).d, undefined, `${how}, ${name}: no display theme-loader.js would refuse`);
            }
        }
        // A display at its defaults (text 100): no scale and no text attribute, as theme-loader.js's applyDisplay sets.
        const plain = boot({ query, referrer: from, storage: { ...noPaint, ov_display: { scheme: 'manual', text: '100', at: now - DAY } }, ...whole });
        assert.deepStrictEqual([paint(plain), plain.ts, plain.attrs['data-ov-text'], plain.attrs['data-ov-colors']], [CARRIED, null, undefined, undefined],
            'whole head, no saved paint, default display: Forest at the default scale');
        // A newer carried display with no saved paint is still the link's (theme-loader.js adopts it).
        const newer = boot({ query: carried({ ta: now, da: now, ts: '1.25' }), referrer: from, storage: noPaint, ...whole });
        assert.deepStrictEqual([paint(newer), newer.ts], [CARRIED, '1.25'], 'whole head, no saved paint, newer carried display: 1.25');
    }
    {   // A first visit, nothing chosen here: the carried look, whole.
        const r = boot({ query: carried({ ta: now, da: now, ts: '1.25' }), referrer: from, ...whole });
        assert.deepStrictEqual([paint(r), r.attrs['data-theme'], r.ts], [CARRIED, 'forest', '1.25'], 'whole head: a first visit paints the carried look');
    }
}

// The rest of what the shared script did still holds: the saved paint alone, and nothing at all.
assert.deepStrictEqual(paint(boot({ storage: { ov_paint: SAVED } })), OWN, 'the saved paint paints with no link');
assert.strictEqual(boot({ storage: { ov_paint: SAVED } }).ground, '#101020', 'and the page ground is its --bg-primary');
assert.deepStrictEqual(paint(boot({})), { accent: null, bg: null }, 'nothing saved and nothing carried: nothing painted');
console.log('look-boot: carried looks only from OpenVibe\'s sites, only paint attributes, each stamp compared separately, the whole head on one look');
