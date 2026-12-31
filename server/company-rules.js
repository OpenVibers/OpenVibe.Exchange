'use strict';
/**
 * The company's rules on a model, read once for every place that shows them: `rules` on each model of AI's catalog
 * (OpenVibe.AI server/company-rules.js): who may use it (age, places, business or private), what it may not be used
 * for, and with whose key it runs here. Exchange's model page (server/views/exchange.js), OpenVibe.Compare's model
 * page (server/http/compare-site.js) and the Compare model API (server/compare.js) all take this one reading.
 *
 * A line counts only with its own https page and a real day it was read, not a day still to come. Anything else (no
 * `rules` from an older AI, a line nobody read, a line without its page or day) is "Not checked yet", never a guess.
 */
const NOT_CHECKED = 'Not checked yet';
const KEY_ANSWERS = Object.freeze(['ours', 'yours', 'open']);
const MAX_SAYS = 300;
const MAX_BANS = 12;

/** One line as AI sends it ({ says, source, read_on }), or null when it cannot be shown as a rule. */
function ruleLine(line, now = Date.now()) {
    if (!line || typeof line !== 'object' || typeof line.says !== 'string') return null;
    const says = line.says.trim();
    if (!says || says === NOT_CHECKED || says.length > MAX_SAYS) return null;
    let page;
    try { page = new URL(String(line.source || '')); } catch { return null; }
    if (page.protocol !== 'https:') return null;
    const day = typeof line.read_on === 'string' ? line.read_on : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) return null;
    // A day still to come (after today, UTC) is not a day it was read: AI refuses one too (company-rules.js checkRule).
    if (day > new Date(now).toISOString().slice(0, 10)) return null;
    return { says, source: page.href, host: page.host.replace(/^www\./, ''), read_on: day };
}

const unread = () => ({ checked: false, says: NOT_CHECKED, source: null, read_on: null });
const lineOf = (line, now) => {
    const l = ruleLine(line, now);
    return l ? { checked: true, says: l.says, source: l.source, read_on: l.read_on } : unread();
};

/**
 * Every field of a model's rules, each with `checked` and the words to show: a line read is its words, page and day; a
 * field not read says "Not checked yet". `checked` on the whole is true when at least one line was read.
 */
function rulesOf(model, now = Date.now()) {
    const rules = model && model.rules && typeof model.rules === 'object' && !Array.isArray(model.rules) ? model.rules : {};
    const company = typeof rules.company === 'string' && rules.company.trim() ? rules.company.trim().slice(0, 80) : null;
    const bans = (Array.isArray(rules.may_not) ? rules.may_not : []).filter((l) => ruleLine(l, now)).slice(0, MAX_BANS).map((l) => lineOf(l, now));
    const key = rules.key && typeof rules.key === 'object' && KEY_ANSWERS.includes(rules.key.answer)
        && typeof rules.key.says === 'string' && rules.key.says.trim()
        ? { checked: true, answer: rules.key.answer, says: rules.key.says.trim().slice(0, MAX_SAYS) }
        : { checked: false, answer: null, says: NOT_CHECKED };
    const out = {
        company: company ? { checked: true, says: company } : { checked: false, says: NOT_CHECKED },
        age: lineOf(rules.age, now),
        places: lineOf(rules.places, now),
        business: lineOf(rules.business, now),
        may_not: bans.length ? { checked: true, says: null, lines: bans } : { checked: false, says: NOT_CHECKED, lines: [] },
        key,
    };
    return { checked: [out.age, out.places, out.business, out.may_not, out.key].some((f) => f.checked), ...out };
}

module.exports = { NOT_CHECKED, KEY_ANSWERS, ruleLine, rulesOf };
