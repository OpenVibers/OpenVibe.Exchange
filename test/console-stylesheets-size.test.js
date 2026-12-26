'use strict';
/**
 * The operator console's own stylesheets (plan 238): every console page links them by the hash of the bytes sent,
 * the app sends them minified (minifying again changes nothing), each stays under a size budget with the same rules
 * in the same order, and the inline stylesheet the designed sections carry is minified too. The minifier fails open:
 * an error, an empty or a larger output sends the file as written.
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { createServer } = require('http');
const { minifyCss } = require('openvibe-shared/minify');
const { boot, check, done } = require('./helpers/boot');
const { createConsoleRoutes } = require('../server/http/console');
const INLINE = require('../server/views/console-ai').CSS;
const minified = require('../server/render/minified-assets');

// Bytes sent per file. Raise one on purpose, not by accident. console-ai.css: 21100 → 22400 (12-24) for the Local model
// page's rules (#574, 21497 bytes on its own), the Models page's gap and 44 px phone rules (#560, 21677 together) and the
// Billing readings on Runs and Usage (#562, 22363 all together).
const BUDGET = { 'css/console-ai.css': 22400, 'css/console-images.css': 5200, 'css/task-defaults.css': 4800 };
const INLINE_BUDGET = 400;

const source = (rel) => fs.readFileSync(path.join(__dirname, '..', 'public', rel), 'utf8');
const version = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
const links = (html) => [...html.matchAll(/<link rel="stylesheet" href="\/(css\/[a-z-]+\.css)(?:\?v=([0-9a-f]+))?"/g)].map((m) => ({ rel: m[1], v: m[2] || null }));
const styles = (html) => [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
// Level 1 may drop an attribute value's quotes ([type="search"] → [type=search]) and sort one rule's selectors.
const selectors = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '').replace(/\[([^\]=]+)=(["'])([^"'\]]*)\2\]/g, '[$1=$3]').match(/[^{};]+(?=\{)/g).map((sel) => sel.split(',').sort().join(','));

async function consolePages() {
    const app = express();
    app.use((req, res, next) => { req.viewer = { kind: 'user', subject: 'usr_01ARZ3NDEKTSV4RRFFQ69G5FAV', role: 'owner', token: 't' }; next(); });
    app.use(createConsoleRoutes({ config: { baseUrl: 'https://openvibe.exchange' }, ai: { adminRequest: async () => ({}), meRequest: async () => ({ tasks: [], defaults: {} }) } }));
    const server = createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        const out = {};
        for (const p of ['/console/providers', '/console/models', '/console/pricebook', '/console/runs', '/console/usage', '/console/defaults', '/console/images']) {
            out[p] = await (await fetch(base + p)).text();
        }
        return out;
    } finally { await new Promise((r) => server.close(r)); }
}

(async () => {
    const pages = await consolePages();

    await check('every console page links its own stylesheet by the hash of the bytes sent', () => {
        const seen = new Set();
        for (const [p, html] of Object.entries(pages)) {
            const own = links(html).filter((l) => minified.MINIFIED.includes(l.rel));
            assert.ok(own.length >= 1, `${p}: links a console stylesheet`);
            for (const l of own) {
                seen.add(l.rel);
                assert.strictEqual(l.v, version(minified.sent(l.rel).body), `${p}: ${l.rel} is linked by the hash of what is sent`);
            }
        }
        assert.deepStrictEqual([...seen].sort(), [...minified.MINIFIED].sort(), 'every listed stylesheet is one a console page links');
    });

    await check('each stylesheet is sent minified, smaller than its source, under its budget, with the same rules', () => {
        for (const rel of minified.MINIFIED) {
            const body = minified.sent(rel).body.toString('utf8');
            const src = source(rel);
            assert.ok(!body.includes('\n'), `${rel}: no line breaks left`);
            assert.strictEqual(minifyCss(body), body, `${rel}: minifying again changes nothing`);
            assert.ok(Buffer.byteLength(body) < Buffer.byteLength(src), `${rel}: smaller than the file on disk`);
            assert.ok(Buffer.byteLength(body) <= BUDGET[rel], `${rel} is ${Buffer.byteLength(body)} bytes, over its ${BUDGET[rel]}-byte budget`);
            assert.deepStrictEqual(selectors(body), selectors(src), `${rel}: the same rules in the same order`);
        }
    });

    await check('the inline stylesheet of the designed sections is minified and inside its budget', () => {
        for (const p of ['/console/providers', '/console/models', '/console/pricebook', '/console/runs', '/console/usage']) {
            // The frame's own inline styles come from openvibe-shared/shell; the console adds only the makers' marks.
            assert.strictEqual(styles(pages[p]).filter((c) => c === INLINE).length, 1, `${p}: the marks' stylesheet once`);
        }
        assert.strictEqual(minifyCss(INLINE), INLINE, 'the inline stylesheet is already minified');
        assert.ok(Buffer.byteLength(INLINE) <= INLINE_BUDGET, `inline stylesheet is ${Buffer.byteLength(INLINE)} bytes, over ${INLINE_BUDGET}`);
        for (const p of ['/console/defaults', '/console/images']) {
            assert.ok(!styles(pages[p]).includes(INLINE), `${p}: no marks' stylesheet`);
        }
    });

    await check('the minifier fails open', () => {
        const src = 'a { color: red }\n';
        assert.strictEqual(minified.minifiedCss(src, () => { throw new Error('boom'); }), src, 'an error keeps the source');
        assert.strictEqual(minified.minifiedCss(src, () => ''), src, 'an empty output keeps the source');
        assert.strictEqual(minified.minifiedCss(src, (s) => `${s}/* longer */`), src, 'a larger output keeps the source');
        assert.strictEqual(minified.minifiedCss(src), 'a{color:red}');
        assert.strictEqual(minified.sent('css/exchange.css'), null, 'a file not listed is not touched');
    });

    const t = await boot();
    try {
        await check('the app serves the minified bytes; only the current hash is immutable', async () => {
            for (const rel of minified.MINIFIED) {
                const { body, version: v } = minified.sent(rel);
                const hashed = await t.get(`/${rel}?v=${v}`);
                assert.strictEqual(hashed.status, 200, rel);
                assert.ok(hashed.buffer.equals(body), `${rel}: the minified bytes are what goes out`);
                assert.match(hashed.headers.get('content-type'), /^text\/css/);
                assert.strictEqual(hashed.headers.get('cache-control'), 'public, max-age=31536000, immutable');
                const stale = await t.get(`/${rel}?v=0000000000`);
                assert.ok(stale.buffer.equals(body) && !/immutable/.test(stale.headers.get('cache-control')), `${rel}: another hash is not kept for a year`);
                const bare = await t.get(`/${rel}`);
                assert.ok(!/immutable/.test(bare.headers.get('cache-control')), `${rel}: no hash, not kept for a year`);
                const again = await t.get(`/${rel}?v=${v}`, { headers: { 'if-none-match': hashed.headers.get('etag'), 'cache-control': 'max-age=0' } });
                assert.strictEqual(again.status, 304, `${rel}: a matching ETag is a 304`);
                const head = await t.get(`/${rel}?v=${v}`, { method: 'HEAD' });
                assert.strictEqual(head.status, 200);
                assert.strictEqual(head.buffer.length, 0, `${rel}: a HEAD has no body`);
            }
            const frame = await t.get('/css/exchange.css');
            assert.strictEqual(frame.text, source('css/exchange.css'), 'the frame stylesheet still goes out as on disk');
            assert.strictEqual((await t.get('/css/no-such.css')).status, 404, 'a missing file is still a 404');
        });
    } finally { await t.close(); }
    done();
})();
