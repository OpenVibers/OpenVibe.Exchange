'use strict';
/**
 * "The company's rules" as a page shows them, from rulesOf() (server/company-rules.js): the same rows on Exchange's
 * model page and OpenVibe.Compare's, each line with its page and the day it was read, "Not checked yet" for the rest.
 * What is kept or trained on is each offer's own data policy, which the page passes in as `kept`.
 */
const { esc } = require('../render/html');
const { NOT_CHECKED } = require('../company-rules');

const TITLE = 'The company\u2019s rules';
const NOTE = 'Set by the company that makes the model, in its own words, shortened. Each line links its page and the day it was read.';
const notChecked = () => `<span class="ex-muted">${NOT_CHECKED}</span>`;

function lineHtml(l) {
    if (!l || !l.checked) return notChecked();
    const host = new URL(l.source).host.replace(/^www\./, '');
    return `${esc(l.says)} <small class="ex-rule-src"><a href="${esc(l.source)}" rel="noopener nofollow">${esc(host)}</a>, read ${esc(l.read_on)}</small>`;
}

/** The rows as a definition list; `kept` is the page's own HTML for each offer's data policy (empty: not checked). */
function rulesList(rules, { kept = '' } = {}) {
    const row = (label, html) => `<div><dt>${esc(label)}</dt><dd>${html}</dd></div>`;
    const bans = rules.may_not.checked
        ? `<ul class="ex-rules-list">${rules.may_not.lines.map((l) => `<li>${lineHtml(l)}</li>`).join('')}</ul>` : notChecked();
    return `<dl class="ex-rules">${[
        row('Company', rules.company.checked ? esc(rules.company.says) : notChecked()),
        row('Age', lineHtml(rules.age)),
        row('Places', lineHtml(rules.places)),
        row('Business or private', lineHtml(rules.business)),
        row('May not be used for', bans),
        row('Whose key', rules.key.checked ? esc(rules.key.says) : notChecked()),
        row('What is kept or trained on', kept || notChecked()),
    ].join('')}</dl>`;
}

module.exports = { TITLE, NOTE, rulesList };
