'use strict';
// The sell page says plainly that nothing is offered before you turn it on, and links How OpenVibe works (12-12, the
// owner: "make sure we're clear, transparent", after an opt-in feature was called "residential IP proxying").
//   node test/sell-plain.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'views', 'exchange.js'), 'utf8');
assert.match(src, /<strong>Off until you turn it on:<\/strong> nothing is offered from a machine until you do the steps above, and switching it off stops new requests going there\./);
assert.match(src, /<a href="https:\/\/openvibe\.network\/how-it-works">How OpenVibe works<\/a>/);
assert.match(src, /<strong>Privacy, said plainly:<\/strong> a community machine sees the prompt\./, 'the privacy line stays');
console.log('sell page: off before you turn it on, and the plain page linked');
