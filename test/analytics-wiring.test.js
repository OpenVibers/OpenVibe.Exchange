'use strict';
/**
 * Exchange's request counting is openvibe-sdk's analytics.forService, wired in server/app.js: on with an ingest URL
 * and a visitor key, a finished request reaches the stub ingest as its route template under a declared mount, with
 * Exchange's service token; a drill mounts nothing; the last close step of server/index.js stops it.
 */
const assert = require('assert');
const http = require('http');
const { boot, check, done } = require('./helpers/boot');
const { createLifecycle } = require('../server/index');

const VISITOR_KEY = Buffer.alloc(32, 23).toString('base64url');

(async () => {
    const batches = [];
    const ingest = await new Promise((resolve) => {
        const s = http.createServer((req, res) => {
            let body = '';
            req.on('data', (c) => { body += c; });
            req.on('end', () => { batches.push({ auth: req.headers.authorization, body: JSON.parse(body) }); res.writeHead(202).end(); });
        });
        s.listen(0, '127.0.0.1', () => resolve(s));
    });
    const env = { ANALYTICS_INGEST_URL: `http://127.0.0.1:${ingest.address().port}/api/v1/analytics/ingest`, ANALYTICS_VISITOR_KEY: VISITOR_KEY };

    await check('a restore drill mounts no request counting', async () => {
        const t = await boot({ env }); // boot runs as a drill unless told otherwise
        try { assert.strictEqual(t.ctx.traffic, null); } finally { await t.close(); }
    });

    await check('a request is counted by its template and the last close step stops counting', async () => {
        const t = await boot({ env: { ...env, EXCHANGE_DRILL: null } });
        assert.ok(t.ctx.traffic, 'forService built from the config');
        await t.get('/api/v1/analysis/ratings/text');
        await createLifecycle({ server: null, ctx: t.ctx, exit: () => {}, signals: false }).stop();
        await t.get('/api/v1/analysis/ratings/text');
        assert.strictEqual(t.ctx.traffic.stats().captured, 1, 'nothing is counted after the stop');
        const events = batches.flatMap((b) => b.body.events);
        assert.strictEqual(events.length, 1, JSON.stringify(batches));
        assert.match(batches[0].auth, /^Bearer \S+$/, 'sent with a service token');
        assert.strictEqual(events[0].site, 'openvibe.exchange');
        assert.strictEqual(events[0].route, '/api/v1/analysis/ratings/:kind');
        assert.strictEqual(events[0].account, null);
        assert.strictEqual(t.network.state.tokenRequests.filter((r) => r.scope === 'network.analytics.ingest').length, 1, 'one ingest-scoped token');
        await new Promise((r) => ingest.close(r));
    });

    done();
})();
