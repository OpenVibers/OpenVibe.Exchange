'use strict';
/**
 * Names for the owner console's Usage (12-10, UI note #453: the section showed "usr_01KKT9AC60…" where a person
 * belongs). AI keys usage by requester: `user:usr_<ULID>`, `project:prj_<ULID>`, `service:<name>`, `app:…`, `mod:…`.
 * People and projects are named here from OpenVibe.Network; services are named by the page itself.
 *
 *   resolve(keys, { token, subject })  →  { 'user:usr_…': { name, handle }, 'project:prj_…': { name } }
 *
 * - A person: Network's public card, GET /api/users/:subject/card → { user: { username, display_name } }
 *   (Network rate-limits it to 240 a minute).
 * - A project: GET /api/v1/projects?all=1 with the owner's own Network token → { projects: [{ id, name }] } (staff see
 *   every project with all=1; anyone else, their own). One read names them all.
 * - At most LIMIT lookups a page, all at once, each given TIMEOUT_MS. What answered (a name, or "no such person") is
 *   kept for TTL_MS; a failure is not kept, so the next page asks again. A failed lookup only leaves that name out:
 *   the page reads "A person · usr_01KK…" and never breaks.
 * - No networkUrl, no lookups (the tests' configs have none: a test never reaches production).
 */
const LIMIT = 30;
const TIMEOUT_MS = 2000;
const TTL_MS = 10 * 60 * 1000;
const MAX_KEPT = 2000;
const SUBJECT_RE = /^usr_[0-9A-HJKMNP-TV-Z]{26}$/;
const PROJECT_RE = /^prj_[0-9A-HJKMNP-TV-Z]{26}$/;

function createConsoleNames({ config = {}, fetchImpl = globalThis.fetch, now = () => Date.now(), log = console, timeoutMs = TIMEOUT_MS } = {}) {
    const kept = new Map();   // 'user:usr_…' | 'projects:<subject>' → { at, value }
    let warnedAt = 0;
    const warn = (what, err) => {
        if (now() - warnedAt < 60_000) return;
        warnedAt = now();
        log.warn(`[exchange] console names: ${what} unavailable: ${String((err && err.message) || err).slice(0, 200)}`);
    };
    const fresh = (key) => {
        const hit = kept.get(key);
        if (hit && now() - hit.at < TTL_MS) return hit;
        if (hit) kept.delete(key);
        return null;
    };
    const keep = (key, value) => {
        if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value);
        kept.set(key, { at: now(), value });
    };
    const read = async (path, token) => {
        const headers = { Accept: 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetchImpl(`${config.networkUrl}${path}`, { headers, signal: AbortSignal.timeout(timeoutMs) });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`Network answered ${res.status}`);
        return await res.json();
    };

    async function person(subject) {
        try {
            const body = await read(`/api/users/${encodeURIComponent(subject)}/card`);
            const u = body && body.user;
            const name = u && String(u.display_name || u.username || '').trim();
            const value = name ? { name: name.slice(0, 80), handle: u.username ? String(u.username).slice(0, 40) : null } : null;
            keep(`user:${subject}`, value);
            return value;
        } catch (err) { warn('a person', err); return undefined; }
    }

    async function projects(token, subject) {
        try {
            const body = await read('/api/v1/projects?all=1', token);
            const list = body && Array.isArray(body.projects) ? body.projects : [];
            const value = new Map(list.filter((p) => p && p.id && p.name).map((p) => [String(p.id), String(p.name).slice(0, 80)]));
            keep(`projects:${subject}`, value);
            return value;
        } catch (err) { warn('projects', err); return null; }
    }

    /** Names for the keys, the first ones first (AI sorts its requesters by cost). Never throws. */
    async function resolve(keys, { token = null, subject = null } = {}) {
        const out = {};
        if (!config.networkUrl || typeof fetchImpl !== 'function') return out;
        const unique = [...new Set((keys || []).map(String))];
        const people = [];
        const projectKeys = [];
        for (const key of unique) {
            const at = key.indexOf(':');
            const kind = key.slice(0, at), id = key.slice(at + 1);
            if (kind === 'user' && SUBJECT_RE.test(id)) {
                const hit = fresh(key);
                if (hit) { if (hit.value) out[key] = hit.value; } else people.push(id);
            } else if (kind === 'project' && PROJECT_RE.test(id)) projectKeys.push(key);
        }
        const jobs = [];
        if (projectKeys.length && token) {
            const hit = fresh(`projects:${subject || ''}`);
            if (hit) nameProjects(projectKeys, hit.value, out);
            else jobs.push(projects(token, subject || '').then((map) => { if (map) nameProjects(projectKeys, map, out); }));
        }
        for (const subjectId of people.slice(0, Math.max(0, LIMIT - jobs.length))) {
            jobs.push(person(subjectId).then((value) => { if (value) out[`user:${subjectId}`] = value; }));
        }
        await Promise.all(jobs);
        return out;
    }
    function nameProjects(keys, map, out) {
        for (const key of keys) { const n = map.get(key.slice('project:'.length)); if (n) out[key] = { name: n }; }
    }

    return { resolve, LIMIT, TTL_MS };
}

module.exports = { createConsoleNames, LIMIT, TIMEOUT_MS, TTL_MS };
