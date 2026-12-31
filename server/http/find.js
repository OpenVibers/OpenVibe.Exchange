'use strict';
/**
 * Find on the search page (the owner, 12-21: one finder for Exchange search, Shoes and the other sites): Shared's find box
 * (openvibe-shared/ov-find, OVFind) posts a link, a few words or a photo to POST /search/find on this site, and this
 * server calls exchange.find (openvibe-sdk/exchange) with the person's own session, so the find is theirs and is charged
 * to their allowance, as a search is. Nothing is kept.
 *
 * Off unless EXCHANGE_FIND_ENABLED=true (config.find.enabled): the page draws no box and the route answers 404.
 *
 * - Signed in and same-site only. The body is read only after both checks, so nobody else makes this server read a photo.
 * - Only what the box sends goes on: url, q, image.data_url and profile. No depth, sources or limit from the browser.
 * - One find at a time per person: a second one while the first runs answers 429 and calls nothing.
 * - The person leaving (Stop, another page) or the time limit hangs up on OpenVibe.AI, which stops the find and charges
 *   only what ran. A find is never retried here.
 * - A failure is a failure: an upstream error, an unreadable answer or the time limit is never answered as "nothing found".
 */
const express = require('express');
const { createExchangeClient } = require('openvibe-sdk/exchange');
const { sameOrigin } = require('./principal');
const ovServe = require('openvibe-shared/serve');

const PATH = '/search/find';
const PROFILE = /^[a-z][a-z0-9_]{0,39}$/;
const PHOTO = /^data:image\/[a-z0-9.+-]+;base64,/i;
// The largest body this route reads: the box takes a photo of up to 5 MiB, which is 6.67 MiB as base64 in its JSON; the
// rest is room for the link or words. nginx's location = /search/find (deploy/nginx/openvibe.exchange.conf) carries the
// same cap as client_max_body_size 7500k, so a photo the box accepts reaches this route instead of a 413 at the edge.
const BODY_MAX = 7500 * 1024;
const text = (v, max) => (typeof v === 'string' && v.trim() ? v.slice(0, max) : undefined);

/** The find request from the box's body: only its own four fields, each its type, or null when it gives nothing to find. */
function findInput(body) {
    const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const input = {};
    const url = text(b.url, 2000), q = text(b.q, 500);
    if (url) input.url = url;
    if (q) input.q = q;
    const photo = b.image && typeof b.image === 'object' && !Array.isArray(b.image) ? b.image.data_url : null;
    if (typeof photo === 'string' && PHOTO.test(photo)) input.image = { data_url: photo };
    if (typeof b.profile === 'string' && PROFILE.test(b.profile)) input.profile = b.profile;
    return input.url || input.q || input.image ? input : null;
}

/** The box's stylesheet and script, only on a page that mounts it. */
function findHead(config) {
    return config.find && config.find.enabled
        ? `<link id="ov-find-css" rel="stylesheet" href="${ovServe.url('ov-find.css')}"><script src="${ovServe.url('ov-find.js')}" defer></script>`
        : '';
}

function createFindRoutes({ config, fetchImpl = globalThis.fetch }) {
    const r = express.Router();
    const find = config.find || {};
    const running = new Set();
    // OpenVibe.AI takes the person's site session only when Exchange's server forwards it with Exchange's Origin.
    const withOrigin = (url, init = {}) => fetchImpl(url, { ...init, headers: { ...(init.headers || {}), Origin: config.baseUrl } });
    const fail = (res, status, error) => res.status(status).set('Cache-Control', 'no-store').json({ error });
    const gate = (req, res, next) => {
        if (!find.enabled) return res.status(404).end();
        if (req.viewer?.kind !== 'user' || !req.viewer.token || !req.viewer.subject) return fail(res, 401, 'Sign in to use Find.');
        if (!sameOrigin(req, config.baseUrl)) return res.sendStatus(403);
        return next();
    };
    r.post(PATH, gate, express.json({ limit: BODY_MAX }), async (req, res) => {
        const input = findInput(req.body);
        if (!input) return fail(res, 400, 'Give a link, a few words or a photo.');
        // Left while the body (a photo) was still coming: the close came before anyone listened, so nothing is started.
        if (!res.socket || res.socket.destroyed) return undefined;
        const who = req.viewer.subject;
        if (running.has(who)) return fail(res, 429, 'One find at a time. Wait for the last one.');
        running.add(who);
        const gone = new AbortController();
        let late = false;
        res.on('close', () => { if (!res.writableFinished) gone.abort(); });
        const timer = setTimeout(() => { late = true; gone.abort(); }, find.timeoutMs);
        try {
            const exchange = createExchangeClient({ developerKey: req.viewer.token, findUrl: find.url, fetchImpl: withOrigin, maxRetries: 0 });
            const answer = await exchange.find(input, { signal: gone.signal });
            if (late) return fail(res, 504, 'Find took too long.');
            if (gone.signal.aborted) return undefined;   // the person left: nobody to answer
            return res.status(200).set('Cache-Control', 'private, no-store').json(answer);
        } catch (err) {
            if (late) return fail(res, 504, 'Find took too long.');
            if (gone.signal.aborted) return undefined;
            if (err instanceof TypeError) return fail(res, 400, 'Find cannot take that.');
            const status = err && err.status;
            console.warn('[exchange] find', status || '', (err && err.code) || '', (err && err.message) || '');
            if (status === 401 || status === 403) return fail(res, 401, 'Sign in again to use Find.');
            if (status === 429) return fail(res, 429, 'Too many finds just now.');
            if (status === 400 || status === 402 || status === 422) return fail(res, status, 'Find refused this.');
            return fail(res, 502, 'Find did not answer.');
        } finally {
            clearTimeout(timer);
            running.delete(who);
        }
    });
    return r;
}

module.exports = { createFindRoutes, findInput, findHead, PATH, BODY_MAX };
