'use strict';
// Copy is a 44 px target on a touch screen (12-09, UI note #413: Copy the call measured 40 x 41 px).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'platform.css'), 'utf8');
assert.match(css, /@media \(pointer: coarse\) \{ \.xh \.xh-copy \{ width: 44px; height: 44px; min-height: 44px; \} \}/);
console.log('copy-touch-target: Copy is 44 px on a touch screen: passed');
