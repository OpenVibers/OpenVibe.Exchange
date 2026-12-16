'use strict';
// A provider's name and Try it break only between words, and Try it stays on one line (12-16, Codex's UI note #1393:
// at 1280 px Gemma's Try it wrapped as "Tr / y / it" and "OpenAI" split across two lines, because the kit's table cells
// break anywhere so a long id never overflows).
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'exchange.css'), 'utf8');
assert.match(css, /\.ovk-table \.ex-offer-name, \.ovk-table \.ex-mini \{ overflow-wrap: normal; \}/, 'names and Try it keep their words whole');
assert.match(css, /\.ex-mini \{ white-space: nowrap; \}/, 'Try it on one line');
console.log('offer-words-whole: provider names and Try it break only between words');
