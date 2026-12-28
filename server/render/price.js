'use strict';
/**
 * A price per million tokens, short: "$3", "$0.75", "$0.00002". Four decimals cover nearly every rate card, but a
 * positive price below them must never read "$0" (a paid model shown as free): it keeps two significant digits.
 */
const fixed = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });
const tiny = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 2 });
function dollars(value) {
    const n = Number(value);
    const text = fixed.format(n);
    return `$${n > 0 && Number(text.replace(/,/g, '')) === 0 ? tiny.format(n) : text}`;
}
module.exports = { dollars };
