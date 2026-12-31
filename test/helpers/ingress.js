'use strict';
// The checked-in ingress (deploy/nginx/openvibe.exchange.conf) as a test sees it: which location a path lands in on the
// openvibe.exchange :443 server, that location's client_max_body_size, and a small front that answers 413 above it the
// way nginx does and passes everything else to the app. No nginx is needed, so CI and this machine run the same check.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const CONF = path.join(__dirname, '../../deploy/nginx/openvibe.exchange.conf');
const NGINX_DEFAULT_BODY = 1024 * 1024;   // nginx's own default when nothing sets client_max_body_size

/** Splits the file into blocks: { head, body: [directive strings], children: [blocks] }. Comments are dropped. */
function parse(src) {
    const text = src.split('\n').map((l) => l.replace(/#.*$/, '')).join('\n');
    const root = { head: '', body: [], children: [] };
    const stack = [root];
    let buf = '';
    for (const ch of text) {
        if (ch === '{') { const b = { head: buf.trim(), body: [], children: [] }; stack[stack.length - 1].children.push(b); stack.push(b); buf = ''; }
        else if (ch === '}') { if (buf.trim()) stack[stack.length - 1].body.push(buf.trim()); stack.pop(); buf = ''; }
        else if (ch === ';') { if (buf.trim()) stack[stack.length - 1].body.push(buf.trim().replace(/\s+/g, ' ')); buf = ''; }
        else buf += ch;
    }
    return root;
}

const size = (v) => {
    const m = /^(\d+)([kKmMgG]?)$/.exec(String(v || '').trim());
    if (!m) throw new Error(`unreadable size ${v}`);
    return Number(m[1]) * ({ '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 })[m[2].toLowerCase()];
};
const directive = (block, name) => {
    const d = block.body.filter((x) => x.split(' ')[0] === name).pop();
    return d ? d.slice(name.length).trim() : null;
};

/** The site's :443 server block for openvibe.exchange. */
function siteServer(src = fs.readFileSync(CONF, 'utf8')) {
    const s = parse(src).children.find((b) => b.head === 'server' && b.body.includes('server_name openvibe.exchange') && b.body.some((d) => /^listen 443\b/.test(d)));
    if (!s) throw new Error('no openvibe.exchange :443 server in the nginx config');
    return s;
}

/** The location nginx picks for a path: exact, then the longest prefix (^~ stops there), then the first regex, else that prefix. */
function locationFor(server, uri) {
    const locs = server.children.filter((b) => /^location\s/.test(b.head)).map((b) => {
        const m = /^location\s+(=|\^~|~\*|~)?\s*(\S+)$/.exec(b.head);
        return { block: b, mod: m[1] || '', arg: m[2] };
    });
    const exact = locs.find((l) => l.mod === '=' && l.arg === uri);
    if (exact) return exact;
    const prefix = locs.filter((l) => (l.mod === '' || l.mod === '^~') && uri.startsWith(l.arg)).sort((a, b) => b.arg.length - a.arg.length)[0];
    if (prefix && prefix.mod === '^~') return prefix;
    const regex = locs.find((l) => (l.mod === '~' || l.mod === '~*') && new RegExp(l.arg, l.mod === '~*' ? 'i' : '').test(uri));
    return regex || prefix || null;
}

/** The body cap nginx applies to a request for this path: the location's own, else the server's, else nginx's default. */
function bodyCap(uri, src) {
    const server = siteServer(src);
    const loc = locationFor(server, uri);
    const own = loc && directive(loc.block, 'client_max_body_size');
    const site = directive(server, 'client_max_body_size');
    return own != null ? size(own) : site != null ? size(site) : NGINX_DEFAULT_BODY;
}

/** A front on a free port: 413 when the body is over the cap for its path (as nginx answers), else proxied to `target`. */
async function front(target) {
    const server = http.createServer((req, res) => {
        const uri = new URL(req.url, 'http://x').pathname;
        const cap = bodyCap(uri);
        const declared = Number(req.headers['content-length'] || 0);
        if (declared > cap) { res.writeHead(413, { 'content-type': 'text/html', connection: 'close' }); res.end('<html><body><h1>413 Request Entity Too Large</h1></body></html>'); req.resume(); return; }
        const up = http.request({ host: '127.0.0.1', port: target.address().port, method: req.method, path: req.url, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
        up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
        req.pipe(up);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return server;
}

module.exports = { CONF, parse, siteServer, locationFor, bodyCap, front, size };
