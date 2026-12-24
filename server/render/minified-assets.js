'use strict';
/**
 * The operator console's own stylesheets, sent minified (plan 238: bounded transfer for normal reads). There is no
 * build step: each file is minified once per process with openvibe-shared/minify (clean-css level 1, which never moves
 * or merges rules) and kept with the hash of the bytes sent, so `asset()`'s ?v= names exactly what goes out and an
 * immutable copy at the edge is never one of another form. It fails open: a minifier error, or an output that is empty
 * or no smaller, sends the file as written. A file that cannot be read is not kept and falls through to the static
 * handler (a 404), so a later read tries again.
 *
 * Only these files: the frame's exchange.css and platform.css are every page's, not the console's.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const cache = require('openvibe-shared/cache-policy');
const { minifyCss } = require('openvibe-shared/minify');

const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
const MINIFIED = Object.freeze(['css/console-ai.css', 'css/console-images.css', 'css/task-defaults.css']);

/** The minified form of `source`, or `source` itself when the minifier throws or does not make it smaller. */
function minifiedCss(source, minify = minifyCss) {
    try {
        const out = String(minify(source) || '');
        return out && Buffer.byteLength(out) < Buffer.byteLength(source) ? out : source;
    } catch { return source; }
}

const entries = new Map();
/** { body: Buffer, version } for a listed file, or null when it is not listed or cannot be read. */
function sent(rel) {
    if (!MINIFIED.includes(rel)) return null;
    if (entries.has(rel)) return entries.get(rel);
    let source;
    try { source = fs.readFileSync(path.join(PUBLIC_DIR, rel), 'utf8'); } catch { return null; }
    const body = Buffer.from(minifiedCss(source));
    const entry = { body, version: crypto.createHash('sha256').update(body).digest('hex').slice(0, 10) };
    entries.set(rel, entry);
    return entry;
}

/** Express middleware: GET/HEAD of a listed file answers its minified bytes; anything else goes on. */
function handler() {
    return (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        const entry = sent(req.path.replace(/^\/+/, ''));
        if (!entry) return next();
        const v = req.query && req.query.v;
        res.set({
            'Content-Type': 'text/css; charset=utf-8',
            'Cache-Control': cache.assetHeaders(req.path, { hashed: v === entry.version }),
            ETag: `"${entry.version}"`,
        });
        return res.send(entry.body); // answers 304 on a matching If-None-Match, and no body to a HEAD
    };
}

module.exports = { MINIFIED, minifiedCss, sent, handler };
