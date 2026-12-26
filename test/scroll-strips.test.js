'use strict';
// Chat-overhaul section 4 adoption in OpenVibe.Exchange: its horizontal strips (console nav, model status tabs,
// search/list category chips, model finder filters) carry Shared's data-ov-scroll="strip" so the pinned ov-scroll
// runtime gives them floating ‹ › paging buttons without changing native scrolling, keyboard or touch behavior.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { consolePage, consoleNav } = require('../server/views/console');
const { directoryList } = require('../server/model-directory');
const { searchPage } = require('../server/views/search');
const { listsPage } = require('../server/views/search-lists');
const { modelsPage } = require('../server/views/platform');

const nav = '<nav class="ex-console-nav" data-ov-scroll="strip" aria-label="AI console">';
assert.ok(consoleNav('overview').includes(nav), 'console section nav is a shared scroll strip');
assert.ok(consolePage({ section: 'overview' }).includes(nav), 'console page nav is a shared scroll strip');
assert.ok(directoryList([], {}).includes('<nav class="xr-tabs" data-ov-scroll="strip" aria-label="Model status">'), 'model status tabs are a shared scroll strip');
assert.ok(searchPage({}).includes('<fieldset class="xs-cats" data-ov-scroll="strip">'), 'search category chips are a shared scroll strip');
assert.ok(listsPage({ signedIn: true }).includes('<fieldset class="xs-cats" data-ov-scroll="strip" aria-labelledby="xl-kind-l">'), 'lists category chips are a shared scroll strip');
assert.ok(modelsPage({ catalog: { models: [] }, query: {} }).includes('<nav class="ex-chips" data-ov-scroll="strip" aria-label="Model filters">'), 'model finder filters are a shared scroll strip');

// The pinned Shared ships the strip runtime and its loader; the site needs no local script.
const sharedRoot = path.dirname(require.resolve('openvibe-shared'));
assert.ok(require('openvibe-shared/files').isBrowserFile('ov-scroll.js'), 'Shared serves ov-scroll.js');
// Since Shared #918 the loader skips opt-out-only pages (data-ov-scroll="off"); every Exchange strip is "strip".
assert.ok(fs.readFileSync(path.join(sharedRoot, 'navbar.js'), 'utf8').includes(`document.querySelector('[data-ov-scroll]:not([data-ov-scroll="off"])')`), 'the navbar loader activates where data-ov-scroll is present');
console.log('scroll-strips: Exchange console, model status, search/list category chips and model finder filters use Shared data-ov-scroll strips');
