'use strict';
// The look-boot script Exchange's pages send, run as the page runs it (no browser: a stub document, address, history
// and localStorage). The script is taken from renderPage's own <head>, so what is tested is what is sent.
//   - a carried look (?ov_look=) counts only from a catalogued OpenVibe site or a subdomain of one; from anywhere else
//     (openvibe.ai, another openvibe.* name, a lookalike, no referrer) it is taken off the address before
//     theme-loader.js can adopt it, and the saved paint is painted;
//   - only theme-loader.js's paint attributes are set (never data-ov-service or another data-ov-* a link names);
//   - each stamp is compared the way theme-loader.js's adoptLook compares it, separately: a carried theme newer
//     than the theme here paints at boot even when the display here is newer (and the other way round), with the
//     newer side's half of the paint and this browser's half for the other, so the first paint is the settled look.
const assert = require('assert');
const vm = require('vm');
const layout = require('../server/render/layout');
const { KEYS } = require('openvibe-shared/look-boot');

const doc = layout.renderPage({ config: { baseUrl: 'https://openvibe.exchange' }, title: 'Models', path: '/', body: '<p>x</p>' });
const scripts = [...doc.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.includes('ov_look='));
assert.strictEqual(scripts.length, 1, 'the head carries one look-boot script');
const BOOT = new vm.Script(scripts[0]);

const DAY = 86400000;
const colours = (accent, bg) => KEYS.map((k) => (k === '--accent' ? accent : k === '--bg-primary' ? bg : ''));
const SAVED = { k: colours('#4455ff', '#101020'), a: { 'data-theme': 'midnight', 'data-theme-mode': 'dark', 'data-ov-colors': 'cb-safe' }, ts: '112', u: 0, at: Date.now() - DAY };
const token = (rec) => Buffer.from(JSON.stringify(rec)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const look = ({ ta = 0, da = 0, ts = '', a = { 'data-theme': 'forest', 'data-theme-mode': 'dark', 'data-ov-colors': 'default' } } = {}) =>
    token({ v: 1, d: {}, da, t: 'forest', c: 0, ta, p: { k: colours('#3fae6a', '#0f1a14'), a, ts, u: 0, at: Date.now() } });

/** Runs the boot on https://openvibe.exchange/models?<query>, arriving from `referrer`, with `storage` in localStorage. */
function boot({ query = '', referrer = '', storage = {} } = {}) {
    const props = {}, attrs = { 'data-ov-service': 'exchange' }, style = { setProperty: (k, v) => { props[k] = v; } };
    let href = `https://openvibe.exchange/models${query ? `?${query}` : ''}`;
    const location = { get href() { return href; }, get search() { return new URL(href).search; } };
    const history = { state: null, replaceState: (_s, _t, url) => { href = new URL(url, href).href; } };
    const store = Object.fromEntries(Object.entries(storage).map(([k, v]) => [k, JSON.stringify(v)]));
    const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
    const documentElement = { style, setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] ?? null };
    BOOT.runInNewContext({ document: { documentElement, referrer }, location, history, localStorage, URL, atob });
    return { accent: props['--accent'] || null, bg: props['--bg-primary'] || null, attrs, href, ground: style.background || null, ts: props['--ov-text-scale'] || null };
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
    const now = Date.now();
    const here = (themeAt, displayAt) => ({ ov_paint: SAVED, ov_theme: { id: 'midnight', at: themeAt }, ...(displayAt ? { ov_display: { scheme: 'auto', at: displayAt } } : {}) });
    const from = 'https://openvibe.live/';
    assert.deepStrictEqual(paint(boot({ query: `ov_look=${look({ ta: now - 7 * DAY })}`, referrer: from, storage: here(now - DAY) })), OWN,
        'an old link does not paint over a newer theme chosen here');
    {   // The reported fault: theme newer than the theme here, display older than the display here (Auto, cb-safe).
        // theme-loader.js adopts the carried theme (ta > themeAt()) a moment after boot, so boot paints that theme
        // at once, with this browser's display half, instead of refusing it and flashing twice.
        const r = boot({ query: `ov_look=${look({ ta: now, da: now - 7 * DAY, ts: '125' })}`, referrer: from, storage: here(now - DAY, now - DAY) });
        assert.deepStrictEqual(paint(r), CARRIED, 'a carried theme newer than the theme here paints at boot even when the display here is newer');
        assert.strictEqual(r.attrs['data-theme'], 'forest', 'and its theme attribute');
        assert.strictEqual(r.attrs['data-ov-colors'], 'cb-safe', 'with the display chosen here, which theme-loader.js keeps');
        assert.strictEqual(r.ts, '112', 'and the text scale chosen here');
    }
    {   // The other way round: display newer than the display here, theme older than the theme here.
        const r = boot({ query: `ov_look=${look({ ta: now - 7 * DAY, da: now, ts: '125' })}`, referrer: from, storage: here(now - DAY, now - DAY) });
        assert.deepStrictEqual(paint(r), OWN, 'a carried display newer than the display here paints at boot even when the theme here is newer');
        assert.strictEqual(r.attrs['data-theme'], 'midnight', 'with the theme chosen here, which theme-loader.js keeps');
        assert.strictEqual(r.attrs['data-ov-colors'], 'default', 'and the carried display colours');
        assert.strictEqual(r.ts, '125', 'and the carried text scale');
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

// The rest of what the shared script did still holds: the saved paint alone, and nothing at all.
assert.deepStrictEqual(paint(boot({ storage: { ov_paint: SAVED } })), OWN, 'the saved paint paints with no link');
assert.strictEqual(boot({ storage: { ov_paint: SAVED } }).ground, '#101020', 'and the page ground is its --bg-primary');
assert.deepStrictEqual(paint(boot({})), { accent: null, bg: null }, 'nothing saved and nothing carried: nothing painted');
console.log('look-boot: carried looks only from OpenVibe\'s sites, only paint attributes, each stamp compared separately');
