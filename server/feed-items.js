'use strict';

/**
 * Exchange in the one feed (openvibe-shared/feed-source; the owner, 12-11: every site in the feed). What is news here is
 * a provider adding models: one card per provider and sync (13 Claude models on 12-11 are one card, not 13), for the
 * last 14 days, at most 12. Retired models are not news (a sync retired 199 OpenRouter ids on 12-10).
 *
 *   feedItems(events, { now?, limit? }) → feed.item@1 rows for createFeedSource's list()
 */
const ORIGIN = 'https://openvibe.exchange';
const DAY = 86_400_000;
const NAMES = {
    anthropic: 'Anthropic', openai: 'OpenAI', gemini: 'Google', google: 'Google', vertex: 'Google Vertex', mistral: 'Mistral',
    deepseek: 'DeepSeek', openrouter: 'OpenRouter', groq: 'Groq', together: 'Together', fireworks: 'Fireworks', xai: 'xAI',
    cerebras: 'Cerebras', replicate: 'Replicate', fal: 'fal', cloudflare: 'Cloudflare', moonshot: 'Moonshot', zhipu: 'Zhipu',
};
const PROVIDER = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const nameOf = (p) => NAMES[p] || (p.charAt(0).toUpperCase() + p.slice(1));

function feedItems(events, { now = Date.now(), limit = 12 } = {}) {
    const since = now - 14 * DAY;
    const groups = new Map();
    for (const e of Array.isArray(events) ? events : []) {
        if (!e || e.type !== 'model.added' || !PROVIDER.test(String(e.provider || '')) || !e.model) continue;
        const at = Date.parse(e.occurred_at);
        if (!Number.isFinite(at) || at < since || at > now + DAY) continue;
        const key = `${e.sync_id}:${e.provider}`;
        const g = groups.get(key) || { sync: e.sync_id, provider: e.provider, at, models: [] };
        g.models.push(String(e.model).slice(0, 80));
        if (at > g.at) g.at = at;
        groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => b.at - a.at).slice(0, Math.max(1, Math.min(limit, 12))).map((g) => {
        const who = nameOf(g.provider);
        const n = g.models.length;
        const shown = g.models.slice(0, 6).join(', ');
        return {
            id: `added-${g.sync}-${g.provider}`, type: 'models', kind: 'update',
            title: n === 1 ? `New on Exchange: ${g.models[0]} from ${who}` : `New on Exchange: ${n} models from ${who}`,
            text: n === 1 ? `${who} now offers ${g.models[0]} through OpenVibe.Exchange.` : `${shown}${n > 6 ? ` and ${n - 6} more` : ''}.`,
            url: `${ORIGIN}/models?provider=${encodeURIComponent(g.provider)}`,
            at: new Date(g.at).toISOString(),
            counts: { models: n },
        };
    });
}

module.exports = { feedItems, ORIGIN };
