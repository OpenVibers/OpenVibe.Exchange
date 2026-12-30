'use strict';
const kit = require('openvibe-shared/kit');
const glyphs = require('openvibe-shared/glyphs');
const thread = require('openvibe-shared/thread');
const legacy = require('./exchange');
const available = (m) => (m.offers || []).filter(legacy.availableOffer);
const listed = (catalog) => legacy.chatModels(catalog);
const unavailable = (catalog) =>
    catalog.unavailable
        ? '<p role="status">The live catalogue is not reachable right now.</p>'
        : '';
const { esc } = require('../render/html');
const { offersFreeState } = require('../free-now');
const firstCall = require('./first-call');
const id = (m) => m.slug || m.canonical;
const price = (v) =>
    v == null
        ? 'Not priced'
        : `$${Number(v).toLocaleString('en-US', { maximumFractionDigits: 4 })}`;
const metric = (v, unit = '') =>
    v == null
        ? 'Not measured'
        : `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}${unit}`;
const { sellable } = require('../offer-rights');
// The row's price is the cheapest offer OpenVibe may sell (server/offer-rights.js), as on the model page: a price
// with no resale agreement on file is the provider's own, never the model's price here (plan 398).
const best = (m) =>
    available(m)
        .filter((o) => o.price && sellable(o))
        .sort(
            (a, b) => a.price.in + a.price.out - b.price.in - b.price.out,
        )[0] ||
    available(m).find(sellable) ||
    {};
// An offer that answers now and OpenVibe may sell: what Try in Chat needs.
const sold = (m) => available(m).some(sellable);
const chat = (m) =>
    `https://openvibe.chat/vibe?models=${encodeURIComponent(id(m))}`;
const rank = (m) =>
    `https://openvibe.compare/ai/models/${encodeURIComponent(id(m))}`;
const section = (title, body) => kit.section({ title, body });
const modelSearch = (query = {}, filters = false, suggest = null) => {
    const field = (name, label, placeholder = '') => `<label>${esc(label)} <input name="${name}" value="${esc(query[name] || '')}" placeholder="${esc(placeholder)}"></label>`;
    const options = filters ? { label: 'Search filters', html: [
        field('provider', 'Provider'), field('capability', 'Capability', 'vision'),
        field('min_price', 'Min $/M out'), field('max_price', 'Max $/M out'),
        field('max_speed_ms', 'Max median ms'), field('rating_kind', 'Benchmark', 'chat.arena'),
        '<button class="ovk-btn ovk-btn--quiet" type="submit">Apply filters</button>',
    ].join('') } : null;
    const form = thread.composer({ action: '/models', method: 'get', name: 'q', value: query.q || '',
        id: filters ? 'model-search' : 'home-model-search', label: 'Search models',
        placeholder: 'Find a model or a provider', sendLabel: 'Search models', maxlength: 120,
        // A model search takes words (typed or spoken), never a camera, photos or files: no + and no file chips (11-14).
        options, attrs: { 'data-ovc-no-draft': '', 'data-ovc-no-more': '', 'data-ovc-no-files': '', style: '--ovt-line:var(--border,#1f2d47);--ovt-accent:var(--accent,#3b82f6)',
            // What rotates in the box (openvibe-shared ov-trending, 4.284.0): this page's own models, never the network's
            // trending people (the owner, 11-16: "the suggestions … animated … shared with the other sites").
            ...(Array.isArray(suggest) && suggest.length ? { 'data-ov-trending-items': JSON.stringify(suggest.slice(0, 12)), 'data-ov-trending': 'off' } : {}) },
        commands: [{ name: 'gemini', hint: 'Find Gemini models', insert: 'gemini' },
            { name: 'gpt', hint: 'Find GPT models', insert: 'gpt' }],
    });
    // The shared prompt is required by default. Filters can be submitted on their own.
    return filters ? form.replace(' data-ovt-text required', ' data-ovt-text') : form;
};
// The home's call is the first one a person copies: the live list's free model (first-call.js), so it answers 200, not 402.
const code = (m) => kit.snippet({ id: 'platform-curl', code: firstCall.examples(m).curl });
/** "$0.05" / "$0.40": prices per million tokens in a person's terms (free shows as Free). */
const perM = (v) => (v == null ? '–' : Number(v) === 0 ? 'Free' : require('../render/price').dollars(v));
const dash = (v, unit = '') => (v == null ? '–' : `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}${unit}`);
// Catalogue rows use short, measured facts without rounding a positive rate to free.
const compactNumber = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 3 });
const measured = v => (typeof v === 'number' || typeof v === 'string') && String(v).trim() !== ''
    && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null;
const compactPrice = value => {
    const n = measured(value);
    if (n == null) return '–';
    if (n === 0) return 'Free';
    // Keep very small positive prices readable in a single cell, never round them to zero.
    return '$' + (n < 1e-8 ? n.toPrecision(3).replace(/(\.\d*?[1-9])0+e/, '$1e').replace(/\.0+e/, 'e') : compactNumber.format(n));
};
const compactContext = value => {
    const n = measured(value);
    if (n == null || n === 0) return null;
    if (n >= 1e6) return compactNumber.format(n % 1048576 === 0 ? n / 1048576 : n / 1e6) + 'M';
    if (n >= 1000) return Math.round(n / 1000) + 'K';
    return String(n);
};
const compactSpeed = speed => {
    const ms = measured(speed?.p50_ms), tokens = measured(speed?.tokens_per_second);
    if (ms != null) return compactNumber.format(ms >= 1000 ? ms / 1000 : ms) + (ms >= 1000 ? ' s' : ' ms');
    return tokens == null ? null : compactNumber.format(tokens) + ' tok/s';
};
const compactProvider = value => String(value || '').replace(/^Google AI Studio\s*\(Gemini API\)$/i, 'Google AI Studio') || null;
const MODEL_COLUMNS = [['price', 'Price in / out'], ['uptime', 'Uptime'], ['speed', 'Speed'], ['context', 'Context'], ['caps', 'Can do'], ['provider', 'Provider']];
function modelColumns(m, o, provider) {
    const uptime = measured(o.uptime), input = measured(o.price?.in), output = measured(o.price?.out);
    const can = key => m.capabilities?.[key] === true || (m.modalities || []).some(v => String(v).toLowerCase() === key);
    const caps = [can('vision') && 'Vision', can('tools') && 'Tools',
        (m.open_weights === true || can('open_weights')) && 'Open weights',
        (can('coder') || can('code') || can('coding')) && 'Code', can('json') && 'JSON'].filter(Boolean).join(' · ');
    return [input == null && output == null ? null : compactPrice(input) + ' / ' + compactPrice(output),
        uptime == null ? null : dash(uptime * 100) + '%', compactSpeed(o.speed),
        compactContext(m.context ?? m.context_window), caps || null, provider];
}
const columnHead = () => '<li class="xm-column-head" aria-hidden="true"><span>Model</span><div class="xm-column-facts">'
    + MODEL_COLUMNS.map(([, label]) => '<span>' + esc(label) + '</span>').join('') + '</div><span></span></li>';

/**
 * The models as rows (home's popular models and /models): the name and its maker with badges, in / out per million,
 * uptime and speed with their labels, and Try in Chat / How it ranks as small quiet buttons. Opus, 11-09.
 */
function table(models, searchMeta = null, options = {}) {
    if (!models.length) return kit.empty({ icon: 'search', title: 'Nothing you can call now matches',
        text: 'The registry below lists every model a provider names, routed or not.',
        action: { href: '/models#directory-more', label: 'See the registry', kind: 'quiet' } });
    return `<ul class="xm-list">${options.context ? columnHead() : ''}${models.map((m) => {
        const offers = available(m);
        const match = searchMeta && searchMeta.get(id(m));
        // A search row shows the offer the search matched, never a stand-in: the cheapest other offer could be outside
        // the provider, price or speed asked for. A match whose offer is no longer up shows no quote at all.
        const matchedOffer = match && (offers.includes(match.offer) && sellable(match.offer) ? match.offer : offers.find((a) => sellable(a) && (a.provider === match.provider || a.provider_name === match.provider)));
        const found = matchedOffer ? match : null;
        const stale = Boolean(match && !matchedOffer);
        // Its uptime is the matched offer's own measurement (unknown stays unknown, never another offer's figure).
        const o = found ? { price: found.price, speed: found.speed, uptime: matchedOffer === match.offer && found.uptime !== undefined ? found.uptime : matchedOffer.uptime, provider_name: found.provider, fixed_price: matchedOffer.fixed_price } : stale ? {} : best(m);
        const quote = found ? matchedOffer : o;
        const badges = [
            // Up now but none OpenVibe may sell: "Not sold here", never a price that is unknown or free.
            !offers.length ? kit.badge('Unavailable') : !sold(m) ? kit.badge('Not sold here', 'warn') : stale ? '' : !o.price ? kit.badge(legacy.unpricedLabel(quote)) : '',
            // The free state of the offers that answer now: a down offer neither offers nor pauses free use here.
            ({ available: kit.badge('Free to try'), paused: kit.badge('Free paused') })[offersFreeState(offers)] || '',
            m.uncensored ? kit.badge('18+', 'bad') : '',
            o.fixed_price ? kit.badge('Fixed price') : '',
        ].filter(Boolean);
        // Only what was measured: a fact with no value is left out, never a dash (the owner, 11-16).
        const fact = (label, value) => (value == null || value === '–' || value === '– / –' ? '' : `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`);
        const provider = compactProvider(found ? found.provider : stale ? null : legacy.providerLabel(quote));
        const columnValues = options.context ? modelColumns(m, o, provider) : null;
        const facts = options.context ? MODEL_COLUMNS.map(([key, label], i) => {
            const value = columnValues[i];
            return `<div class="xm-fact-${key}"><dt>${esc(label)}</dt><dd${value == null ? ' class="xm-unknown" aria-label="Not measured"' : ` title="${esc(value)}"`}>${esc(value ?? '–')}</dd></div>`;
        }).join('') : null;
        // The measured quality / task hint remains attached to the model link, without shifting the six fixed cells.
        const nameHint = options.context ? [m.name, legacy.familyLabel(m), found?.quality ? `${dash(found.quality.elo)} Elo · ${found.quality.games} games` : '', found?.task_match].filter(Boolean).join(' · ') : null;
        return `<li class="xm-row"><div class="xm-name"><a href="/models/${encodeURIComponent(id(m))}"${nameHint ? ` title="${esc(nameHint)}"` : ''}>${esc(m.name)}</a><span class="xm-maker">${esc(legacy.familyLabel(m))}</span>${options.context ? `<span class="xm-phone-provider" title="${esc(provider || 'Not measured')}">${esc(provider || '–')}</span>` : ''}${badges.length ? `<span class="xm-badges${badges.length > 3 ? ' xm-badges--wide' : ''}">${badges.join(' ')}</span>` : ''}</div>`
            + (options.context ? `<dl class="xm-facts">${facts}</dl>` : `<dl class="xm-facts">${fact('In / out per M', `${perM(o.price?.in)} / ${perM(o.price?.out)}`)}${fact('Uptime', o.uptime == null ? '–' : `${dash(o.uptime * 100)}%`)}${fact('Speed', o.speed?.tokens_per_second != null ? `${dash(o.speed.tokens_per_second)} tok/s` : o.speed?.p50_ms == null ? '–' : `${dash(o.speed.p50_ms)} ms`)}${options.context && m.context != null && Number.isFinite(Number(m.context)) ? fact('Context', Number(m.context).toLocaleString('en-US')+' tokens') : ''}${options.context ? fact('Can do', [m.capabilities?.vision===true?'Vision':null,m.capabilities?.tools===true?'Tools':null,m.open_weights===true||m.capabilities?.open_weights===true?'Open weights':null].filter(Boolean).join(' · ')||null) : ''}${found?.quality ? fact('Quality', `${dash(found.quality.elo)} Elo · ${found.quality.games} games`) : ''}${found ? fact('Provider', found.provider) : ''}${found?.task_match ? fact('Task match', found.task_match) : ''}</dl>`)
            + `<p class="xm-acts">${sold(m) ? kit.button({ href: chat(m), label: 'Try in Chat', icon: 'chat', kind: 'quiet', small: true, attrs: { 'aria-label': `Try ${m.name} in Chat`, title: 'Try in Chat' } }) : ''} ${kit.button({ href: rank(m), label: 'How it ranks', icon: 'trophy', kind: 'quiet', small: true, attrs: { 'aria-label': `How ${m.name} ranks`, title: 'How it ranks' } })}</p></li>`;
    }).join('')}</ul>`;
}
// What each way of calling costs, in the reader's words (home's Pricing section and /pricing). Opus, 11-09.
const glyph = (name) => require('openvibe-shared/glyphs').svg(name);
const PRICING = [
    ['key', 'Your own provider key', "The provider's price. OpenVibe adds 0%, with no cap and no end date."],
    ['coin', 'Managed models', 'The input and output price per million tokens shown on each model, before you call.'],
    ['server', 'Your own endpoint', 'An hourly price, quoted before it starts; it stops when idle.'],
    ['search', 'Search', "Each engine's price per 1,000 searches; the free engines first."],
];
const pricingRows = () => `<ul class="xpr-list">${PRICING.map(([icon, name, what]) => `<li><span class="xpr-ic" aria-hidden="true">${glyph(icon)}</span><span class="xpr-t"><strong>${esc(name)}</strong><span>${esc(what)}</span></span></li>`).join('')}</ul>`
    + '<p class="xpr-note">Every price shows before you call, and you pay only for what you use, from your Vibes.</p>';
// From a price to a call (plan item 157): the public pages lead to the key, the usage, the own endpoint and the GPU
// quote, and each says its cap and who says yes before anything is spent. The words follow what those pages enforce:
// a key's monthly cap (dashboard.js), a service's yes with its task cap and its optional daily limit (/privacy/spending:
// "No daily limit" is a choice, and AI's day_cap_vibes null means none), Billing's hold and the owner's GPU
// cap (/own), and a quote that rents nothing while renting stays off until the owner sets a key and a cap.
const CALL_PATH = [
    ['key', 'Make a key', '/dashboard/keys#new', 'Make a key for the API endpoint. It shows once.', 'Calls stop at the cap you set.',
        'Each key has a monthly cap you set, and calls stop at it. A $0 key calls free models only.',
        'You make each key and can revoke it at any time.'],
    ['chart', 'See what you spent', '/dashboard/usage', 'See spending by key, model and day, or download CSV.', 'Reading usage spends nothing.',
        'It spends nothing: it shows what your key and service caps let through.',
        'A service pays from your Vibes only after you say yes in Privacy: never more than your cap on one task, and your daily limit if you set one.'],
    ['server', 'Rent a GPU of your own', '/own', 'A private GPU for one model or your own weights, by the hour.', 'Nothing starts until you press Start.',
        "Billing holds the worst case before a GPU is rented, the owner's monthly GPU cap is checked first, and it stops after your idle minutes.",
        'Nothing starts until you press Start, and it stays off until the owner turns it on.'],
    ['gauge', 'Price one first', '/own#quote', 'Get a GPU quote (dry run) before you rent one.', 'A quote spends nothing.',
        'A quote spends nothing: no GPU starts and no Vibes are charged.',
        'Renting is off by default. The owner must set a provider key and a monthly cap first.'],
];
function callPath() {
    const rows = CALL_PATH.map(([icon, name, href, what, short, cap, yes], i) => `<li class="xpr-step"><div class="xpr-step-top"><span class="xpr-ic" aria-hidden="true">${glyph(icon)}</span><span class="xpr-step-num" aria-label="Step ${i + 1}">${i + 1}</span></div>`
        + `<a class="xpr-go" href="${esc(href)}">${esc(name)}</a><p>${esc(what)}</p><p class="xpr-safe">${esc(short)}</p>`
        + `<details class="xpr-explain"><summary>How it works<span class="ex-sr">: ${esc(name)}</span></summary><p>${esc(cap)}</p><p>${esc(yes)}</p></details></li>`).join('');
    return `<section class="xpr xpr-path" aria-labelledby="xpr-path-h"><h2 id="xpr-path-h">From price to your first call</h2><ol class="xpr-steps">${rows}</ol></section>`;
}
function pricing() {
    return section('Pricing', pricingRows());
}
// Why Exchange: three cards, each with its mark, its words and the page that says more (the owner, 11-12: the
// reasons read as bare text flush against their boxes).
const REASONS = [
    ['route', 'The cheapest route', 'Every call goes to the cheapest provider that is up, among every offer of the model you name.', '/models', 'Compare the offers'],
    ['chart', 'Measured, not guessed', 'Prices come from the live catalogue; speed and uptime from real requests. A number nobody has measured stays unknown.', '/status', 'See the status'],
    ['shield', 'Uncensored & abliterated, 18+', 'Abliterated and uncensored models that answer what filtered models refuse, through the same API, for adults who opt in. The floor applies on every request.', '/uncensored', 'Uncensored models'],
];
function reasons() {
    return `<section class="xp-features" aria-label="Why OpenVibe.Exchange">${REASONS.map(([icon, title, text, href, label]) =>
        `<article class="xp-feature" data-ov-reveal><span class="xp-feature-ic" aria-hidden="true">${glyph(icon)}</span><h3>${esc(title)}</h3><p>${esc(text)}</p><a class="xp-feature-a" href="${href}"><span class="xp-link-label">${esc(label)}</span><span aria-hidden="true">${glyph('arrow-right')}</span></a></article>`).join('')}</section>`;
}
const QUESTIONS = [
    ['code', 'Can I use my existing client?', 'Yes. Point any OpenAI-compatible client at the Exchange endpoint with your Exchange key; Anthropic-style clients work through /v1/messages.', '/docs', 'Read the docs'],
    ['chat', 'Where can I talk to a model?', 'In Vibe on OpenVibe.Chat: talk to any model here, or two side by side.', 'https://openvibe.chat/vibe', 'Open Vibe'],
    ['server', 'What does my own endpoint cost?', 'An hourly price for the computer it runs on, quoted before it starts; it stops when idle. Compute prices lists what each provider charges.', '/compute', 'Compute prices'],
];
const question = ([icon, q, a, href, label]) => `<details class="xp-q"><summary><span class="xp-q-ic" aria-hidden="true">${glyph(icon)}</span><span class="xp-q-t">${esc(q)}</span><span class="xp-q-chev" aria-hidden="true">${glyph('chevron')}</span></summary><div class="xp-q-a"><p>${esc(a)}</p><a href="${href}">${esc(label)}</a></div></details>`;
function questions() {
    return section('Questions', `<div class="xp-faq">${QUESTIONS.map(question).join('')}</div>`);
}

// /compute: what an hour of a computer or a GPU costs at each provider (the owner, 11-12: the raw table ran off a
// phone; "this compute list should be on openvibe.compare … or at least interconnected"). Cards by kind, the cheapest
// marked, the provider's own price page one tap away; the same list is GET /api/compute/prices, and OpenVibe.Compare
// compares it.
const PROVIDER = { baseten: 'Baseten', daytona: 'Daytona', e2b: 'E2B', fly: 'Fly.io', runpod: 'RunPod', modal: 'Modal', vast: 'Vast.ai', lambda: 'Lambda', tierhive: 'TierHive' };
const REGION = { 'us-pdx-1': 'US West', 'eu-lon-1': 'London', us: 'US', eu: 'EU', iad: 'Virginia', ewr: 'New Jersey', 'provider-default': "The provider's region", global: '20 locations' };
const gb = (mb) => (Number(mb) < 1024 ? `${Number(mb) || 0} MB` : `${Math.round((Number(mb) || 0) / 1024)} GB`);
// Hourly VPS cost fractions of a cent: enough digits that $0.000136 never reads $0.000.
const perHour = (n) => `$${Number(n).toFixed(n < 0.001 ? 6 : n < 0.01 ? 4 : n < 0.1 ? 3 : 2)}`;
function ago(iso, now) {
    const days = Math.floor((now - Date.parse(iso)) / 86400000);
    return !Number.isFinite(days) ? 'recently' : days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}
/**
 * Run it by the hour (12-05): the three hourly products, each a live ranking on OpenVibe.Run (our own and shared nodes
 * first, then TierHive, Hetzner, OVH, Daytona, E2B and the rest, cheapest first) and one SDK call.
 */
const HOURLY = [
    ['linux', 'A VPS', 'server', 'A small Linux server for a bot, a build or a long job.'],
    ['browser', 'A browser', 'globe', 'A real browser your agent drives, with its own desk.'],
    ['code', 'An agent box', 'spark', 'A sandbox where an agent runs code and tools.'],
];
function hourlySection() {
    const card = ([kind, title, icon, note]) => `<li class="xc-h"><span class="xc-ic" aria-hidden="true">${glyph(icon)}</span><span class="xc-t"><b>${esc(title)}</b><small>${esc(note)}</small></span>`
        + `<a class="xc-h-go" href="https://openvibe.run/api/v1/compute/offers?kind=${kind}" rel="noopener">Cheapest now ${glyph('open')}</a></li>`;
    return `<section class="xc-group" id="hourly"><h2><span class="xc-ic" aria-hidden="true">${glyph('clock')}</span>Run it by the hour</h2>`
        + `<p class="xc-note">OpenVibe picks the cheapest place that can run it right now: our own and shared machines first, then TierHive, Hetzner, OVH, Daytona, E2B and the rest. Billed by the second or the hour, as each provider bills.</p>`
        + `<ul class="xc-hourly">${HOURLY.map(card).join('')}</ul>`
        + `<pre class="xc-code"><code>await run.compute.offers({ kind: 'linux' })</code></pre>`
        + `<p class="xc-note">From code: <a href="https://github.com/OpenVibers/OpenVibe.SDK">openvibe-sdk</a>, or the same list as JSON from each button above, open to anyone.</p></section>`;
}
// A row read more than OLD_DAYS ago says so on its own line, by its date (12-29: the book sat 17 days unread, unseen).
const OLD_DAYS = 14;
// "12 December", with the year only for a reading more than half a year old.
const lastRead = (iso, now) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC',
    ...(now - Date.parse(iso) > 180 * 86400000 ? { year: 'numeric' } : {}) });
const dayOf = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
function computePage({ prices = [], checked_at, now = Date.now() }) {
    const kinds = [['gpu', 'GPUs', 'chip', 'For models and anything that needs a graphics card.'], ['cpu', 'Computers', 'server', 'Sandboxes and desks: one or two CPUs and a few GB of memory.'],
        ['vps', 'Hourly VPS', 'cloud', 'A whole small server by the hour: agents, bots and builds. Shared CPU, NVMe, IPv4 through mapped ports, up to 20 locations; a $3 top-up comes first.']];
    // Past its review date (or with none), a row is shown but never ranked or called cheapest.
    const current = (p) => Number.isFinite(p.expires_at) && now < p.expires_at;
    const age = (p) => Math.floor((now - Date.parse(p.checked_at)) / 86400000);
    const old = (p) => !(age(p) <= OLD_DAYS);
    const nameOf = (p) => PROVIDER[p.provider] || p.provider;
    // A row priced by the core (Daytona, 12-29) says core, never vCPU: a core is 1 or 2 vCPUs there.
    const what = (p) => p.gpu ? `${p.gpu} · ${gb(p.gpu_mb)}` : p.kind === 'vps' ? `${gb(p.ram_mb)} · ${p.disk_gb} GB NVMe`
        : p.cores ? `${p.cores} core${p.cores === 1 ? '' : 's'} · ${gb(p.ram_mb)} memory` : `${p.cpu} vCPU · ${gb(p.ram_mb)} memory`;
    // A VPS row says in how many locations its size exists, not which: the row keeps the specs, never cut off.
    const where = (p) => p.kind === 'vps' ? (p.locations ? `${p.locations} locations` : '') : (REGION[p.region] || p.region || '');
    const readOn = (p) => Number.isFinite(Date.parse(p.checked_at)) ? `Price from ${dayOf(p.checked_at)}, ${age(p)} days old` : 'Price with no date';
    const row = (p, cheapest) => {
        const name = nameOf(p);
        // Daytona's own price page calls the cheap tier "Preemptible": the machine may be stopped at any time.
        // The tag says the provider's word, so a reader who has seen the page recognises the row.
        const tags = [cheapest ? '<span class="xc-tag is-best">Cheapest</span>' : '',
            old(p) ? `<span class="xc-tag is-old">${esc(readOn(p))}</span>` : !current(p) ? '<span class="xc-tag is-old">Past review date</span>' : '',
            p.interruptible ? '<span class="xc-tag" title="The provider may stop this machine at any time">Preemptible</span>' : '',
            p.plan ? `<span class="xc-tag">${esc(p.plan)}</span>` : '',
            p.promotion ? `<span class="xc-tag is-promo" title="${esc(p.promotion)}">Offer</span>` : ''].join('');
        return `<li class="xc-row"><span class="xc-mark" aria-hidden="true">${esc(name.charAt(0))}</span><span class="xc-t"><b>${esc(name)}</b><small>${esc([what(p), where(p)].filter(Boolean).join(' · '))}</small>${p.note ? `<small class="xc-why">${esc(p.note)}</small>` : ''}${tags ? `<span class="xc-tags">${tags}</span>` : ''}</span>`
            + `<span class="xc-p"><b>${perHour(p.hourly)}<small>/hour</small></b><small>$${Number(p.per_second).toFixed(6)}/second</small></span>`
            + `<a class="xc-src" href="${esc(p.source)}" rel="noopener nofollow" target="_blank" aria-label="${esc(name)}'s price page">${glyph('open')}</a></li>`;
    };
    const shown = kinds.map(([kind, title, icon, note]) => {
        const all = prices.filter((p) => (p.kind || (p.gpu ? 'gpu' : 'cpu')) === kind);
        const fresh = all.filter(current).sort((a, b) => a.hourly - b.hourly);
        return { kind, title, icon, note, fresh: fresh.filter((p) => !p.cores), cores: fresh.filter((p) => p.cores), past: all.filter((p) => !current(p)) };
    }).filter((g) => g.fresh.length || g.cores.length || g.past.length);
    // The cheapest is ranked among rows of one unit: a row priced by the core follows them, never called cheapest.
    const groups = shown.map(({ kind, title, icon, note, fresh, cores, past }) => {
        const list = fresh.map((p, i) => row(p, i === 0)).concat(cores.map((p) => row(p, false)), past.map((p) => row(p, false)));
        return `<section class="xc-group" id="${kind}"><h2><span class="xc-ic" aria-hidden="true">${glyph(icon)}</span>${esc(title)} <span class="xc-n">${list.length}</span></h2><p class="xc-note">${esc(note)}</p><ul class="xc-list">${list.join('')}</ul></section>`;
    }).join('');
    // One quiet line above the lists (12-29: a coloured box pushed the page down); the rows carry the marks.
    const past = prices.filter((p) => old(p) || !current(p));
    const days = [...new Set(past.map((p) => (old(p) && Number.isFinite(Date.parse(p.checked_at)) ? lastRead(p.checked_at, now) : '')))];
    const one = past.length === 1;
    const why = days.length === 1 && days[0] ? `${one ? 'was' : 'were'} last read on ${esc(days[0])}`
        : past.every((p) => !current(p)) ? (one ? 'is past its review date' : 'are past their review date') : (one ? 'needs' : 'need') + ' a new reading';
    const stale = past.length ? `<p class="xc-stale" role="status">${glyph('history')}<span>${past.length} of ${prices.length} ${prices.length === 1 ? 'price' : 'prices'} ${why}; ${one ? 'it is' : 'they are'} marked below.</span></p>` : '';
    return `<div class="ex-wrap xc">${kit.head({ title: 'Compute prices', sub: `What an hour of a computer or a GPU costs at each provider, checked ${ago(checked_at, now)}.` })}`
        + `<nav class="xc-jump" aria-label="Kinds">${shown.map(({ kind, title, icon }) => `<a href="#${kind}">${glyph(icon)}${esc(title)}</a>`).join('')}<a href="#hourly">${glyph('clock')}Run it by the hour</a><a href="https://openvibe.compare/compute">${glyph('scale')}Compare them on OpenVibe.Compare</a></nav>`
        + stale
        + hourlySection()
        + groups
        + `<p class="xc-foot">Base compute only: storage, network and plan fees may apply, and offers are per account. The same list is <a href="/api/compute/prices">GET /api/compute/prices</a> (JSON, open to anyone). <a href="/">Model prices</a></p></div>`;
}
/** /pricing: the page, with its head (it had no h1). */
function pricingPage() {
    return `<div class="ex-wrap xp">${kit.head({ title: 'Pricing', sub: 'What a call costs, before you make it.' })}<section class="xpr">${pricingRows()}</section>${callPath()}</div>`;
}
/** A model's name as a person reads it: a raw id ("qwen/qwen4-max") becomes "Qwen4 Max"; a real name is kept. */
const UPPER = new Set(['gpt', 'oss', 'glm', 'ai', 'vl', 'tts', 'asr', 'llm', 'xl']);
function readable(name) {
    const n = String(name || '');
    if (!/^[a-z0-9._-]+\/[a-z0-9._:-]+$/.test(n)) return n;
    return n.split('/').pop().replace(/[-_]+/g, ' ').split(' ').filter(Boolean)
        .map((w) => (UPPER.has(w) ? w.toUpperCase() : /^\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}
/** New this week (plan §AB.37): each model first seen in the last seven days, its maker and the day, to its page. */
function freshSection(fresh) {
    const rows = (Array.isArray(fresh) ? fresh : []).filter((m) => m && m.id && m.name);
    if (!rows.length) return '';
    const PROVIDERS = { gemini: 'Google', openai: 'OpenAI', anthropic: 'Anthropic', openrouter: 'OpenRouter', arena: 'LMArena', deepseek: 'DeepSeek', mistral: 'Mistral', xai: 'xAI', meta: 'Meta' };
    const day = (t) => { const d = Date.parse(t || ''); return Number.isFinite(d) ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : ''; };
    const iso = (t) => { const d = Date.parse(t || ''); return Number.isFinite(d) ? new Date(d).toISOString() : ''; };
    const list = kit.list(rows.map((m) => kit.row({ href: `/models/${encodeURIComponent(m.id)}`, title: readable(m.name),
        mark: `<span class="xh-new-ic${m.status === 'spotted' ? ' is-spotted' : ''}" aria-hidden="true">${glyph(m.status === 'spotted' ? 'eye' : 'spark')}</span>`,
        badge: m.status === 'spotted' ? ` ${kit.badge('Spotted')}` : '',
        meta: day(m.first_seen_at), metaIso: iso(m.first_seen_at),
        sub: [PROVIDERS[m.provider] || m.provider, m.status === 'spotted' ? 'not on sale yet' : 'on sale'].filter(Boolean).join(' · ') })));
    return homeSection('New this week', list, { href: '/models?status=spotted', label: 'Every model spotted' });
}
/**
 * The home (the owner, 11-16, /ov-gui-polish on a phone): the promise, one line to find a model, a key and the docs, the
 * call itself in a card with its copy button in its own bar; the real counts (ready to call, tracked, providers, the
 * week's tokens, the median reply); the popular models full width with only the numbers that were measured; what is
 * new; why; what it costs; questions. Sections are headings with a "more" link, never a card around cards.
 */
const compact = (n) => {
    const v = Number(n) || 0;
    if (v >= 1e9) return `${(v / 1e9).toFixed(v >= 1e10 ? 0 : 1)}B`;
    if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e8 ? 0 : 1)}M`;
    if (v >= 1e4) return `${Math.round(v / 1e3)}K`;
    return v.toLocaleString('en-US');
};
const slug = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function homeSection(title, body, more = null) {
    const idOf = `xh-${slug(title)}`;
    const link = more ? `<a class="xh-more" href="${esc(more.href)}"><span class="xp-link-label">${esc(more.label)}</span><span aria-hidden="true">${glyph('arrow-right')}</span></a>` : '';
    return `<section class="xh-sec" aria-labelledby="${idOf}" data-ov-reveal><header class="xh-sec-h"><h2 id="${idOf}">${esc(title)}</h2>${link}</header>${body}</section>`;
}
// The copy button is the bar's own (kit.js copies any [data-ovk-copy]; it shows once copying works), centred in the bar.
// The list comes first on the home as on every other page: it needs no key, so it is shown whether or not a model is
// free now. Beside a free model it says what free: true means and the call follows; with none free (or the list not
// read) it says why and no call is shown.
const listCard = (note) => `<div class="xh-code xh-code-list"><div class="xh-code-h"><span class="xh-code-ic" aria-hidden="true">${glyph('code')}</span><span class="xh-code-t">The models, no key needed</span>`
    + `<button type="button" class="xh-copy" data-ovk-copy="#platform-list" aria-label="Copy the command" title="Copy" hidden>${glyph('copy')}</button></div>${kit.snippet({ id: 'platform-list', code: firstCall.LIST_CURL })}`
    + `<div class="xh-code-notes"><p class="xh-code-note">${note}</p></div></div>`;
const codeCard = (free, list) => (free
    ? `<div class="xh-codes">${listCard(esc(firstCall.LIST_SENTENCE).replace('free: true', '<code>free: true</code>'))}`
        + `<div class="xh-code"><div class="xh-code-h"><span class="xh-code-ic" aria-hidden="true">${glyph('code')}</span><span class="xh-code-t">Your first call, free</span><code>${esc(free)}</code>`
        + `<button type="button" class="xh-copy" data-ovk-copy="#platform-curl" aria-label="Copy the call" title="Copy" hidden>${glyph('copy')}</button></div>${code(free)}`
        // The same rules every other page shows beside this call: free, one at a time, 429 when busy, the list, the 404.
        + `<div class="xh-code-notes">${firstCall.notes(free, 'xh-code-note').join('')}</div></div></div>`
    : listCard(esc(firstCall.noFreeSentence(list))));
function home({ catalog, usage, viewer, fresh = [], directory = null, free = firstCall.UNKNOWN }) {
    const models = listed(catalog);
    const tracked = Array.isArray(directory?.models) ? directory.models : [];
    const providers = new Set(tracked.map((m) => m.provider).filter(Boolean)).size;
    const tokens = usage?.totals ? Number(usage.totals.tokens_in || 0) + Number(usage.totals.tokens_out || 0) : null;
    const keyHref = viewer?.kind === 'user' ? '/dashboard/keys#new' : '/auth/login?next=%2Fdashboard%2Fkeys%23new';
    const popular = [...models].sort((a, b) => (b.requests_7d || 0) - (a.requests_7d || 0)).slice(0, 6);
    const count = (v) => (typeof v === 'number' ? `<b data-ov-ticker="${v}">${v.toLocaleString('en-US')}</b>` : `<b>${esc(v)}</b>`);
    const stat = ([v, label, icon, href]) => (v == null || v === 0 || v === '' ? '' : `<li>${href ? `<a href="${href}">` : '<span>'}<span class="xh-st-ic" aria-hidden="true">${glyph(icon)}</span><span class="xh-st-t">${count(v)}<small>${esc(label)}</small></span>${href ? '</a>' : '</span>'}</li>`);
    // A figure nobody has measured is left out, never shown as "Not measured".
    const numbers = `<ul class="xh-stats" aria-label="Exchange in numbers" data-ov-reveal>${[
        [models.filter((m) => available(m).length).length || null, 'ready to call', 'check', '/models'],
        [tracked.length || null, providers ? `tracked · ${providers} providers` : 'models tracked', 'layers', '/models#directory-more'],
        [tokens ? compact(tokens) : null, 'tokens this week', 'chart', null],
        [catalog.median_reply_ms == null ? null : metric(catalog.median_reply_ms, ' ms'), 'median reply', 'clock', '/status'],
    ].map(stat).join('')}</ul>`;
    const suggest = [...new Set([...popular.map((m) => m.name), ...models.map((m) => legacy.familyLabel(m))].filter(Boolean))];
    return `<div class="ex-wrap xp xh">${unavailable(catalog)}`
        + `<section class="xp-hero"><div class="xh-hero-main"><h1>One API for every model.<br>Pay what the model costs.</h1>${modelSearch({}, false, suggest)}`
        + `<p class="xh-cta">${kit.button({ href: keyHref, label: 'Get a key', icon: 'key' })}${kit.button({ href: '/docs', label: 'Read the docs', kind: 'quiet', icon: 'book' })}</p></div>`
        + `${codeCard(firstCall.freeModel(free), free)}</section>`
        + numbers
        + homeSection('Popular models', table(popular), models.length > popular.length ? { href: '/models', label: `All ${models.length}` } : null)
        + freshSection(fresh)
        + reasons()
        + homeSection('Pricing', pricingRows(), { href: '/pricing', label: 'Pricing' })
        + homeSection('Questions', `<div class="xp-faq">${QUESTIONS.map(question).join('')}</div>`)
        + '</div>';
}
function modelsPage({ catalog, directory, query = {}, selection = null }) {
    const { Find, selection: select } = require('../models-find');
    const picked = selection || select(catalog, directory, query);
    const { spec, values, up, down, searchMeta, count } = picked;
    const listed = picked.listed || [];
    const filtered = Find.form({ ...spec, values, count });
    const full = values.status !== undefined || Boolean(values.q || values.provider || values.maker || values.price_range || values.capability || values.context || values.max_speed_ms || values.sort);
    // Don't make a large hidden catalogue the cost of opening the page. The count is complete, and one native GET keeps
    // every filter and opens the rest. Small or explicitly filtered sets stay wholly in the fold.
    const shown = full ? down : down.slice(0, 100);
    const more = down.length > shown.length ? `<p><a class="xm-unavailable-more" href="/models?${esc(Find.write(spec, {...values,status:'unavailable'}).toString())}#directory-more">See all ${down.length.toLocaleString('en-US')} unavailable models</a></p>` : '';
    const registry = down.length ? `<details class="xm-unavailable" id="directory-more"${values.status && !['all','available'].includes(values.status) ? ' open' : ''}><summary>Unavailable to call now <span>${down.length.toLocaleString('en-US')}</span></summary><p class="xm-note">Provider listings and dated prices; these models have no live call here.</p>${require('../model-directory').directoryList(shown,{status:'all',sort:values.sort},[],{folded:true})}${more}</details>` : '';
    const live = up.length ? `<section class="xm-callable" aria-label="Callable models"><h2>Callable now <span>${up.length.toLocaleString('en-US')}</span></h2>${table(up,searchMeta,{context:true})}</section>` : '<p class="xm-empty">Nothing you can call now matches.</p>';
    // Up at their provider but with no offer OpenVibe may sell (plan 398): listed apart, never counted as callable now
    // (xm-callable carries only the row layout).
    const notSold = listed.length ? `<section class="xm-callable xm-listed" aria-label="Listed, not sold here"><h2>Listed, not sold here <span>${listed.length.toLocaleString('en-US')}</span></h2><p class="xm-note">These models answer at their provider, but no resale agreement is on file, so OpenVibe does not sell them and has no Try in Chat for them.</p>${table(listed,null,{context:true})}</section>` : '';
    return `<div class="ex-wrap xp xm-page"><h1 class="xm-heading">Models</h1>${unavailable(catalog)}<div class="xm-find">${filtered}</div>${live}${notSold}${registry}${!count ? '<p class="xm-note">No models match these filters.</p>' : ''}${callPath()}<p class="ex-more"><a href="https://openvibe.compare/">Compare models side by side on OpenVibe.Compare ${glyphs.svg('arrow-right', { size: 16 })}</a></p></div>`;
}
module.exports = { callPath, computePage, home, modelsPage, pricing, pricingPage, table };
