'use strict';
// Keep Exchange choices in step with AI's search/locale.js. A locale is an explicit
// limit, not a hint: an invalid or unconfirmed choice must never become an unrestricted search.
const names = {
    region: new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' }),
    language: new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }),
};
const notCountry = new Set(['ZZ', 'EU', 'EZ', 'UN', 'QO', 'XA', 'XB']);
const currentCountry = (code) => {
    try { return new Intl.Locale(`und-${code}`).region === code; } catch { return false; }
};
function choices(kind) {
    const list = [];
    for (const a of 'abcdefghijklmnopqrstuvwxyz') for (const b of 'abcdefghijklmnopqrstuvwxyz') {
        const code = a + b, upper = code.toUpperCase();
        if (kind === 'region' && (notCountry.has(upper) || !currentCountry(upper))) continue;
        const name = names[kind].of(kind === 'region' ? upper : code);
        if (name) list.push([code, name]);
    }
    return Object.freeze(list.sort((a, b) => a[1].localeCompare(b[1], 'en')));
}
const REGIONS = choices('region'), LANGUAGES = choices('language');
const allowed = { region: new Set(REGIONS.map(([key]) => key)), language: new Set(LANGUAGES.map(([key]) => key)) };
const label = { region: 'Region', language: 'Language' };
function localeOf(source = {}) {
    const out = {};
    for (const key of Object.keys(allowed)) {
        const value = source[key];
        // The native select has one explicit "Any" option. An array, object, whitespace-only
        // value or unknown code is invalid rather than equivalent to this option.
        if (value == null || value === '') continue;
        const code = typeof value === 'string' ? value.trim().toLowerCase() : '';
        if (!allowed[key].has(code)) throw new Error(`${label[key]} must be one of the listed choices.`);
        out[key] = code;
    }
    return out;
}
// The same bounded search settings are valid as the search part of a monitor/feed
// configuration. This does not create, activate or schedule a monitor.
function searchLimits(source = {}) {
    const locale = localeOf(source);
    if (source.limit == null) return locale;
    if (!Number.isInteger(source.limit) || source.limit < 1 || source.limit > 50) throw new Error('Limit must be a whole number from 1 to 50.');
    return { limit: source.limit, ...locale };
}
function confirmsLocale(receipt, locale) {
    return Object.entries(locale).every(([key, value]) => receipt && receipt[key] === value);
}
const unconfirmed = 'The search did not confirm the selected region or language. Its results cannot be shown as matching those limits.';
const watchUnavailable = 'Watches with a chosen region or language are not available yet. Nothing was saved.';
module.exports = { localeOf, searchLimits, confirmsLocale, REGIONS, LANGUAGES, unconfirmed, watchUnavailable };
