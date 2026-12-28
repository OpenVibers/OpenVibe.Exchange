'use strict';
/**
 * A stand-in OpenVibe.AI client for the page tests: the shape of GET /api/v1/exchange/catalog and /usage, and a
 * chat that answers in the run's voice. It records every chat call so a test can assert what was sent.
 */
function createFakeAi({ chat = null, community = [] } = {}) {
    const calls = [];
    const freeData = { known: true, ids: ['local2/llama-3.2-1b-instruct'] };
    const catalog = {
        generated_at: '2026-11-06T09:00:00.000Z', window_days: 7, count: 3, free_available: true,
        families: [{ name: 'DeepSeek', models: 1, offers: 2 }, { name: 'Qwen', models: 1, offers: 1 }, { name: 'Llama', models: 1, offers: 1 }],
        models: [
            {
                slug: 'deepseek/deepseek-chat', canonical: 'deepseek/deepseek-chat', name: 'DeepSeek Chat', family: 'DeepSeek',
                variant: null, uncensored: false, type: 'chat', context: 131072, max_output: 8192,
                capabilities: { tools: true, json: true, vision: false, stream: true }, modalities: ['text'], description: null,
                requests_7d: 120, requests_today: 20, community: false,
                offers: [
                    {
                        provider: 'deepseek', provider_name: 'DeepSeek', model: 'deepseek-chat', id: 'deepseek/deepseek-chat@v1',
                        trust: 'first-party', access: 'OWN_DEPLOYMENT', free: false, free_tier: true, free_now: true, status: 'up',
                        price: { in: 0.28, out: 0.42, cached: 0.028, per: '1M tokens', currency: 'USD' },
                        speed: { p50_ms: 400, p95_ms: 900 }, uptime: 0.99, uptime_24h: 0.99, requests_24h: 40, requests_7d: 100, requests_today: 15,
                        data_policy: { trains: false, retention_days: 0, region: 'cn' }, updated_at: null,
                    },
                    {
                        provider: 'deepinfra', provider_name: 'DeepInfra', model: 'deepseek-chat', id: 'deepseek/deepseek-chat@v1',
                        trust: 'first-party', access: 'AUTHORIZED_WHOLESALE', free: false, free_tier: false, free_now: false,
                        price: { in: 0.2, out: 0.3, cached: 0.02, per: '1M tokens', currency: 'USD' },
                        speed: { p50_ms: 700, p95_ms: 2000 }, uptime: 0.9, requests_7d: 20, requests_today: 5,
                        data_policy: null, updated_at: null,
                        service_tier: 'flex', latency_class: ['background', 'batch'],
                        free_allowance: { tokens: 100, used: 40, left: 60, period: 'month', shared: true, ends_at: '2026-11-24T08:00:00Z', ended: false },
                    },
                ],
            },
            {
                slug: 'qwen/qwen3-32b', canonical: 'qwen/qwen3-32b', name: 'Qwen3 32B', family: 'Qwen',
                variant: null, uncensored: false, type: 'chat', context: 131072, max_output: 8192,
                capabilities: { tools: true, json: true, vision: false, stream: true }, modalities: ['text'], description: null,
                requests_7d: 40, requests_today: 3, community: false,
                offers: [{
                    provider: 'novita', provider_name: 'Novita', model: 'qwen3-32b', id: 'qwen/qwen3-32b@v1',
                    trust: 'first-party', access: 'AUTHORIZED_WHOLESALE', free: false, free_tier: false, free_now: false,
                    price: { in: 0.4, out: 0.9, cached: 0.04, per: '1M tokens', currency: 'USD' },
                    speed: { p50_ms: 520, p95_ms: 1200 }, uptime: 0.97, requests_7d: 40, requests_today: 3,
                    data_policy: { trains: false, retention_days: 30, region: 'sg' }, updated_at: '2026-11-06T00:00:00.000Z',
                }],
            },
            {
                slug: 'meta-llama/llama-3-8b-abliterated', canonical: 'meta-llama/llama-3-8b-abliterated', name: 'Llama 3 8B abliterated',
                family: 'Llama', variant: 'abliterated', uncensored: true, type: 'chat', context: 8192, max_output: 4096,
                capabilities: { tools: false, json: false, vision: false, stream: true }, modalities: ['text'], description: null,
                requests_7d: 12, requests_today: 2, community: true,
                offers: [{
                    provider: 'owner-box', provider_name: 'Owner’s machine', model: 'llama-3-8b-abliterated', id: null,
                    trust: 'community', access: 'OWN_DEPLOYMENT', free: true, price: null,
                    speed: { p50_ms: 900, p95_ms: 2400 }, uptime: 0.97, requests_7d: 12, requests_today: 2,
                    data_policy: null, updated_at: null,
                }],
            },
        ],
    };
    const usage = {
        generated_at: '2026-11-06T09:00:00.000Z', days: 30, from: '2026-10-07', to: '2026-11-06',
        today: { requests: 8, tokens_in: 800, tokens_out: 200, cost_usd: 0.0012 },
        totals: { requests: 40, tokens_in: 4000, tokens_out: 1000, cost_usd: 0.006 },
        by_day: [{ day: '2026-11-05', requests: 20, tokens_in: 2000, tokens_out: 500, cost_usd: 0.003 }, { day: '2026-11-06', requests: 8, tokens_in: 800, tokens_out: 200, cost_usd: 0.0012 }],
        by_model: [{ provider: 'deepseek', model: 'deepseek-chat', requests: 40, tokens_in: 4000, tokens_out: 1000, cost_usd: 0.006 }],
        by_product: [{ product: 'live', requests: 30, tokens_in: 3000, tokens_out: 800, cost_usd: 0.005, models: [{ provider: 'deepseek', model: 'deepseek-chat', requests: 30 }] }],
    };
    const communityData = { generated_at: '2026-11-06T09:00:00.000Z', offers: community };
    const deepDives = new Map();
    const deepDiveCalls = [];
    return {
        calls,
        configured: true,
        async directory() { return { models: [
            { id: 'deepseek/deepseek-chat', provider: 'deepseek', model: 'deepseek-chat', name: 'DeepSeek Chat', status: 'available', routing_enabled: true, context_window: 131072, price: { input_per_million: 0.2, output_per_million: 0.3 } },
            { id: 'google/gemini-preview', provider: 'google', model: 'gemini-preview', name: 'Gemini Preview', status: 'preview', routing_enabled: false, context_window: 1000000, price: { input_per_million: null, output_per_million: null, source: null } },
            { id: 'google/gemini-old', provider: 'google', model: 'gemini-old', name: 'Gemini Old', status: 'retired', routing_enabled: false, retired_at: '2026-11-10T00:00:00Z', price: {} },
            { id: 'arena/anonymous-silver', provider: 'arena', model: 'anonymous-silver', name: 'anonymous-silver', status: 'spotted', routing_enabled: false,
                first_seen_at: '2026-11-11T00:00:00Z', sources: [{ url: 'https://lmarena.ai/leaderboard/text', observed_at: '2026-11-11T00:00:00Z' }], price: {} },
        ] }; },
        async modelEvents() { return { count: 1, events: [{ id: '42:added:gemini-new', type: 'model.added', provider: 'gemini',
            model: 'gemini-new', occurred_at: '2026-11-11T00:00:00Z', sync_id: 42 }] }; },
        // AI's search engines as GET /api/v1/exchange/search/engines answers them.
        async searchEngines() {
            return [
                { id: 'openvibe', kinds: ['web'], price_per_1000: 0, byok: false, available: true, healthy: true },
                { id: 'searxng', kinds: ['web'], price_per_1000: 0, byok: false, available: false, healthy: true },
                { id: 'openverse', kinds: ['images'], price_per_1000: 0, byok: false, available: true, healthy: true },
                { id: 'commons', kinds: ['images'], price_per_1000: 0, byok: false, available: true, healthy: true },
                { id: 'iconify', kinds: ['icons'], price_per_1000: 0, byok: false, available: true, healthy: true },
            ];
        },
        // Deep dives (AI workflows research.deep_dive and design.deep_dive): a small in-memory run the page tests drive.
        async deepDiveDepths(kind = 'research') {
            if (kind === 'research') return { kind: 'research', depths: [
                { key: 'quick', label: 'Quick', pages: 8, price_usd: 0.1, minutes: 1, analysis: 'reads the 8 best pages and answers with their sources' },
                { key: 'thorough', label: 'Thorough', pages: 16, price_usd: 0.3, minutes: 3, analysis: 'reads 16 pages from more searches' },
                { key: 'expert', label: 'Expert', pages: 30, price_usd: 0.8, minutes: 6, analysis: 'reads 30 pages, every angle the plan finds' },
            ] };
            return { depths: [
                { key: 'quick', label: 'Quick', sites: 6, price_usd: 0.2, minutes: 3, analysis: 'captures and reads each site' },
                { key: 'thorough', label: 'Thorough', sites: 15, price_usd: 0.5, minutes: 8, analysis: 'more sites' },
                { key: 'expert', label: 'Expert', sites: 30, price_usd: 1.2, minutes: 18, analysis: 'plus interactions, accessibility and speed' },
            ], capture: { enabled: true } };
        },
        async deepDiveCreate({ question, depth, sites = [], subject, kind = 'research' }) {
            deepDiveCalls.push({ create: { question, depth, sites, kind } });
            deepDives.set('run_TEST', { id: 'run_TEST', run_id: 'run_TEST', kind, question, depth, price_usd: kind === 'research' ? 0.1 : 0.2, status: 'running', step: 'plan', progress: 0.03, steps: [], plan: null, reads: [], candidates: [], captures: [], report: null, error: null, owner: { type: 'user', id: subject || 'usr_TEST' }, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
            return { deep_dive: deepDives.get('run_TEST') };
        },
        async deepDiveGet(id) { const row = deepDives.get(id); if (!row) throw Object.assign(new Error('not found'), { status: 404 }); return { deep_dive: row }; },
        async deepDiveState(id) { const row = deepDives.get(id); if (!row) throw Object.assign(new Error('not found'), { status: 404 }); return { deep_dive: { id: row.id, kind: row.kind, status: row.status, step: row.step, progress: row.progress, steps: row.steps, plan: row.plan, reads: row.reads, candidates: row.candidates, captures: row.captures, error: row.error } }; },
        async deepDiveList(subject) { return [...deepDives.values()].filter((d) => d.owner && d.owner.id === subject); },
        async deepDiveSites(id, body) { const row = deepDives.get(id); if (!row) throw Object.assign(new Error('not found'), { status: 404 }); deepDiveCalls.push({ id, body }); row.candidates = row.candidates.filter((c) => !(body.drop || []).includes(c.url)); for (const url of body.add || []) row.candidates.push({ id: 'site_x', url, title: url, reason: 'added' }); row.status = 'running'; return { deep_dive: row }; },
        async deepDiveCancel(id) { const row = deepDives.get(id); if (row) { row.status = 'cancelled'; } deepDiveCalls.push({ id, cancel: true }); return { deep_dive: row }; },
        async deepDiveShot() { return { buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), contentType: 'image/png' }; },
        deepDives, deepDiveCalls,
        // GET /api/v1/decisions/models: a price unlike the one /decisions once wrote in its code, so a page that still
        // writes its own shows the wrong one.
        async decisionModels() { return { generated_at: '2026-11-06T09:00:00.000Z', models: [
            { id: 'gemini/gemini-decision-1', provider: 'gemini', name: "Google's Decisions API", price_in_per_mtok: 0.12, price_out_per_mtok: 0, speed_p50_ms: null, calibrated: true, max_questions: 1000, inputs: ['text', 'image', 'audio', 'video', 'document'], available: true },
        ] }; },
        // 2026-11-16: another window (?window=; AI #627) answers with that window's figures: here, every offer at half
        // uptime and four times the week's requests, and no _7d fields (as AI leaves them out).
        async catalog(window) {
            if (!window || window === '7d') return catalog;
            return { ...catalog, window, models: catalog.models.map((m) => ({ ...m, requests: (m.requests_7d || 0) * 4, requests_7d: undefined,
                offers: m.offers.map((o) => ({ ...o, uptime: 0.5, requests: (o.requests_7d || 0) * 4, requests_7d: undefined })) })) };
        },
        // AI's public GET /v1/models?available=1, as Exchange keeps it (server/ai.js freeModels): the models marked free.
        async freeModels() { return freeData; },
        async usage() { return usage; },
        async communityOffers() { return communityData; },
        async ownStatus() { return { enabled: false, reason: 'The owner has not added a GPU provider key yet, so no endpoint can start.', models: [], idle_minutes: 10, public_base: 'https://ai.openvibe.services/api/v1/own-endpoints' }; },
        async ownList() { return { endpoints: [] }; },
        async chat(args) {
            calls.push(args);
            if (chat) return chat(args);
            return {
                content: `An answer from ${args.model}.`, model: args.model, provider: 'deepseek', run_id: 'run_TEST', cost_usd: 0.00012,
                usage: { tokens_in: 10, tokens_out: 20 }, tokens_in: 10, tokens_out: 20, latency_ms: 420,
                why: ['cheapest healthy offer within your ceiling'],
                explain: {
                    objective: 'balanced',
                    reasons: ['cheapest healthy offer within your ceiling', 'the provider answered and the latency is measured'],
                    selected: 'deepseek/deepseek-chat',
                    candidates: [
                        { provider: 'deepseek', model: 'deepseek-chat', eligible: true, excluded_reason: null, cost: 0.00012, latency: 420 },
                        { provider: 'deepinfra', model: 'deepseek-chat', eligible: false, excluded_reason: 'over your price ceiling', cost: 0.0003, latency: 700 },
                    ],
                },
            };
        },
        catalogData: catalog,
        freeData,
        usageData: usage,
        communityData,
    };
}

const downAi = {
    configured: false,
    async catalog() { return { generated_at: '2026-11-06T09:00:00.000Z', unavailable: true, count: 0, models: [], families: [], what: 'catalog' }; },
    async usage() { return { generated_at: '2026-11-06T09:00:00.000Z', unavailable: true, days: 30, by_day: [], by_model: [], by_product: [], today: null, totals: null, what: 'usage' }; },
    async communityOffers() { return { generated_at: '2026-11-06T09:00:00.000Z', unavailable: true, offers: [] }; },
    async decisionModels() { return { generated_at: '2026-11-06T09:00:00.000Z', unavailable: true, models: [] }; },
    async chat() { const e = new Error('AI is not configured for this service'); e.code = 'ai.not_configured'; e.status = 503; throw e; },
};

module.exports = { createFakeAi, downAi };
