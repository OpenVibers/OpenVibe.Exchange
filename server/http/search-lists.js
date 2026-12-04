'use strict';
/**
 * /search/lists (12-04, the owner's Exa ask): the person's lists on OpenVibe.AI (/v1/search/lists, Exa's Websets),
 * made and read with their own Network session, never the Exchange service token. A list made here searches free
 * engines only (AI's rule for a person's own list); with an Exchange key through the API it may use every engine.
 */
const express = require('express');
const views = require('../views/search-lists');
const { raw, esc } = require('../render/html');
const { send } = require('../render/layout');
const { sameOrigin } = require('./principal');

const ID = /^slst_[0-9A-HJKMNP-TV-Z]{26}$/;
const one = (v, max) => String(v == null ? '' : v).slice(0, max);
const why = (err) => (err && err.status === 429 ? String(err.message || 'Too many lists right now')
    : err && err.status === 422 ? String(err.message || 'That list cannot be built')
        : err && err.status === 503 ? 'Lists are not available right now' : 'OpenVibe.AI did not answer; try again');

function createSearchListRoutes({ config, ai }) {
    const r = express.Router();
    r.use('/search/lists', express.urlencoded({ extended: false, limit: '16kb' }));
    const user = (req) => req.viewer && req.viewer.kind === 'user';
    const page = (req, res, o, status = 200) => send(res, status, { viewer: req.viewer, config, path: req.originalUrl, index: false, ...o });
    const apiBase = config.api && config.api.publicUrl;

    async function index(req, res, { form = {}, note = '', status = 200 } = {}) {
        let lists = [], unavailable = '';
        if (user(req)) {
            try { lists = (await ai.meRequest(req.viewer.token, '/v1/search/lists')).data || []; } catch (err) { unavailable = why(err); }
        }
        return page(req, res, {
            title: 'Lists', index: true,
            description: 'Find a list on the web: companies, people, papers or places, each checked against what you need, with the columns you ask for and their sources, as CSV.',
            body: raw(views.listsPage({ signedIn: user(req), lists, form, note, apiBase, unavailable })),
        }, status);
    }
    r.get('/search/lists', (req, res) => index(req, res, {
        form: { query: one(req.query.q, 500), entity: one(req.query.entity, 20), criteria: one(req.query.criteria, 1600), columns: one(req.query.columns, 3000) },
    }).catch((err) => res.status(500).end(esc(String(err && err.message || err)))));

    r.post('/search/lists', async (req, res) => {
        if (!user(req)) return res.redirect(303, '/auth/login?next=%2Fsearch%2Flists');
        if (!sameOrigin(req, config.baseUrl)) return res.sendStatus(403);
        const b = req.body || {};
        const form = { query: one(b.query, 500), entity: one(b.entity, 20), criteria: one(b.criteria, 1600), columns: one(b.columns, 3000), count: one(b.count, 4), names: one(b.names, 8000) };
        const body = {
            query: form.query.trim(),
            entity: views.ENTITIES.some(([k]) => k === form.entity) ? form.entity : 'other',
            criteria: views.linesOf(form.criteria, 5, 300),
            enrichments: views.columnsOf(form.columns),
            count: form.count === '25' ? 25 : 10,
        };
        // Their own names: checked and filled in, none searched for; the list is as long as the names.
        const names = views.namesOf(form.names);
        if (names.length) { body.candidates = names; delete body.count; }
        try {
            const made = await ai.meRequest(req.viewer.token, '/v1/search/lists', { method: 'POST', body });
            return res.redirect(303, `/search/lists/${encodeURIComponent(made.id)}`);
        } catch (err) {
            return index(req, res, { form, note: why(err), status: err && err.status === 429 ? 429 : 422 });
        }
    });

    const read = (req, rejected = false) => ai.meRequest(req.viewer.token, `/v1/search/lists/${encodeURIComponent(req.params.id)}${rejected ? '?rejected=1' : ''}`);
    const missing = (req, res, err) => page(req, res, {
        title: 'Lists', body: raw(`<div class="ex-wrap ex-narrow">${require('openvibe-shared/kit').empty(err && err.status === 404
            ? { icon: 'search', title: 'No such list', text: 'It may belong to another account, or it is older than 30 days.', action: { href: '/search/lists', label: 'Lists' } }
            : { title: 'OpenVibe.AI is unavailable', text: why(err), action: { href: '/search/lists', label: 'Try again' } })}</div>`),
    }, err && err.status === 404 ? 404 : 502);

    r.get('/search/lists/:id.csv', async (req, res) => {
        if (!user(req)) return res.redirect(303, `/auth/login?next=${encodeURIComponent(req.originalUrl)}`);
        if (!ID.test(req.params.id)) return res.sendStatus(404);
        try {
            const list = await read(req);
            res.set({ 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${req.params.id}.csv"` }).type('text/csv').send(views.csvOf(list));
        } catch (err) { res.status(err && err.status === 404 ? 404 : 502).type('text/plain').send(why(err)); }
    });
    r.get('/search/lists/:id/state', async (req, res) => {
        if (!user(req)) return res.status(401).json({ error: 'sign in' });
        if (!ID.test(req.params.id)) return res.sendStatus(404);
        try {
            const l = await read(req);
            res.set('Cache-Control', 'no-store').json({ status: l.status, candidates: l.candidates, verified: l.verified, matched: l.matched });
        } catch (err) { res.status(err && err.status === 404 ? 404 : 502).json({ error: why(err) }); }
    });
    r.get('/search/lists/:id', async (req, res) => {
        if (!user(req)) return res.redirect(303, `/auth/login?next=${encodeURIComponent(req.originalUrl)}`);
        if (!ID.test(req.params.id)) return missing(req, res, { status: 404 });
        const rejected = req.query.rejected === '1';
        try {
            const list = await read(req, rejected);
            return page(req, res, { title: list.query, body: raw(views.listPage({ list, rejected })) });
        } catch (err) { return missing(req, res, err); }
    });
    for (const [act, method, path] of [['cancel', 'POST', (id) => `/v1/search/lists/${id}/cancel`], ['delete', 'DELETE', (id) => `/v1/search/lists/${id}`]]) {
        r.post(`/search/lists/:id/${act}`, async (req, res) => {
            if (!user(req)) return res.redirect(303, '/auth/login?next=%2Fsearch%2Flists');
            if (!sameOrigin(req, config.baseUrl)) return res.sendStatus(403);
            if (!ID.test(req.params.id)) return res.sendStatus(404);
            try { await ai.meRequest(req.viewer.token, path(encodeURIComponent(req.params.id)), { method }); } catch (err) { if (!err || err.status !== 404) return missing(req, res, err); }
            return res.redirect(303, act === 'delete' ? '/search/lists' : `/search/lists/${encodeURIComponent(req.params.id)}`);
        });
    }
    return r;
}

module.exports = { createSearchListRoutes };
