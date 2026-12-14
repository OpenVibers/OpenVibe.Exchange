'use strict';
/**
 * The owner's Images page (12-13, the owner: "make the image model options and configuration completely and vastly
 * adjustable via the admin panel … budget shit … let me even choose paid models over free preference for some of them
 * depends on the importance of image being generated … default values that make the most sense … I don't wanna pay more
 * than like $1 per day for now … interconnect everything with openvibe.exchange").
 *
 * One page, read from OpenVibe.AI's console section `images` (server/images/admin.js):
 *   - the images-wide budget: what OpenVibe's own pictures spent today and this month, against a day and a month limit;
 *   - every image task (The Rundown's covers, a devblog's art, a picture for a wiki …) as a card: free first / best first /
 *     my order, the most one picture may cost, its own day budget, its size, and what it spent today;
 *   - every image model with its price per picture and a switch;
 *   - the last pictures made, with their task, model and cost.
 * Built from the Kit (openvibe-shared/kit): sections, stats, the segmented control, switches and buttons; no native select.
 */
const kit = require('openvibe-shared/kit');

const { esc } = kit;
const money = (n, digits = 2) => (n == null || !Number.isFinite(Number(n)) ? '—' : `$${Number(n).toFixed(Number(n) !== 0 && Math.abs(Number(n)) < 0.01 ? 4 : digits)}`);
const NAMES = {
    'live.rundown.cover': 'The Rundown’s covers',
    'blog.devblog.art': 'Devblog title art',
    'blog.post.cover': 'Blog post covers',
    'image.picture': 'Pictures for pages (Wiki and others)',
    'image.generate': 'People’s own pictures',
};
const nameOf = (task) => NAMES[task.name] || task.name;
const SIZES = ['1344x768', '1024x1024', '768x1344', '1536x640'];

function budgetSection(b) {
    const day = b.daily_usd == null ? 'no day limit' : money(b.daily_usd);
    const left = b.left_usd == null ? 'no limit' : money(b.left_usd);
    const stats = kit.stats([
        [`${money(b.today_usd)} of ${day}`, 'Spent today'],
        [left, 'Left today'],
        [String(b.pictures_today || 0), 'Pictures today'],
        [`${money(b.month_usd)}${b.monthly_usd == null ? '' : ` of ${money(b.monthly_usd)}`}`, 'This month'],
    ], { label: 'Image spend' });
    const pct = b.daily_usd ? Math.min(100, Math.round(100 * (b.today_usd || 0) / b.daily_usd)) : 0;
    const form = `<form class="ovk-form ex-img-budget" method="post" action="/console/images/budget">
      <label class="ex-img-money"><span>A day</span><span class="ex-img-dollar">$</span><input name="daily_usd" type="number" inputmode="decimal" min="0" max="1000" step="0.01" value="${esc(b.daily_usd ?? '')}" placeholder="No limit"></label>
      <label class="ex-img-money"><span>A month</span><span class="ex-img-dollar">$</span><input name="monthly_usd" type="number" inputmode="decimal" min="0" max="100000" step="0.01" value="${esc(b.monthly_usd ?? '')}" placeholder="No limit"></label>
      ${kit.button({ label: 'Save the budget', small: true })}
    </form>`;
    return kit.section({
        id: 'budget', title: 'Budget', icon: 'wallet',
        note: `What OpenVibe's own pictures may cost. Over it, only free models draw until ${esc(b.resets || 'midnight UTC')}. A person paying with their own Vibes is never counted or stopped by it.`,
        body: `${stats}<div class="ex-img-meter" role="meter" aria-label="Today's image budget used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>${form}`,
    });
}

function taskCard(task, prefer) {
    const items = prefer.map((p) => ({ value: p.value, label: p.label }));
    const sizes = [...new Set([...(task.size ? [task.size] : []), ...SIZES])];
    const why = prefer.find((p) => p.value === task.prefer);
    return `<form class="ovk-form ex-img-task" method="post" action="/console/images/task" data-image-task="${esc(task.name)}">
      <input type="hidden" name="task" value="${esc(task.name)}">
      <header class="ex-img-task-head">
        <div><h3>${esc(nameOf(task))}</h3><p>${esc(task.sentence || '')}</p></div>
        <div class="ex-img-task-spend"><strong>${money(task.today_usd)}</strong><span>${esc(String(task.pictures_today || 0))} today</span></div>
      </header>
      <div class="ex-img-task-prefer">${kit.segmented({ name: 'prefer', items, value: task.prefer || 'free', ariaLabel: `Which models ${nameOf(task)} tries first` })}
        <p class="ovk-muted" data-prefer-says>${esc(why ? why.says : '')}</p></div>
      <div class="ex-img-task-fields">
        <label class="ex-img-money"><span>Most a picture</span><span class="ex-img-dollar">$</span><input name="max_usd_per_picture" type="number" inputmode="decimal" min="0" max="10" step="0.001" value="${esc(task.max_usd_per_picture ?? '')}" placeholder="Any"></label>
        <label class="ex-img-money"><span>A day</span><span class="ex-img-dollar">$</span><input name="budget_usd_per_day" type="number" inputmode="decimal" min="0" max="1000" step="0.01" value="${esc(task.budget_usd_per_day ?? '')}" placeholder="No limit"></label>
        <fieldset class="ex-img-sizes"><legend>Size</legend>${kit.chips({ name: 'size', single: true, options: sizes.map((s) => [s, s.replace('x', ' × '), s === (task.size || '')]) })}</fieldset>
      </div>
      <footer class="ex-img-task-foot"><span class="ovk-muted">${task.policy_from === 'owner' ? 'Your settings' : 'OpenVibe’s defaults'}${task.model && task.model.model && task.model.model !== 'openvibe/auto' ? ` · starts with ${esc(task.model.model)}` : ''}</span>${kit.button({ label: 'Save', small: true })}</footer>
    </form>`;
}

function modelRow(m) {
    const price = m.price_per_picture_usd;
    return `<form class="ex-img-model${m.on ? ' is-on' : ''}" method="post" action="/console/images/model">
      <input type="hidden" name="provider" value="${esc(m.provider)}"><input type="hidden" name="model" value="${esc(m.model)}">
      <div class="ex-img-model-name"><strong>${esc(m.name)}</strong><span class="ovk-muted">${esc(m.provider_name)}${m.provider_status !== 'active' ? ' · provider off' : ''}${m.note ? ` · ${esc(m.note)}` : ''}</span></div>
      <label class="ex-img-money ex-img-model-price"><span class="ovk-sr">Price a picture for ${esc(m.name)}</span><span class="ex-img-dollar">$</span><input name="price_per_picture_usd" type="number" inputmode="decimal" min="0" max="10" step="0.0001" value="${esc(price ?? '')}" placeholder="No price"></label>
      <label class="ex-img-model-on"><span class="ovk-sr">${esc(m.name)} draws pictures</span><input type="checkbox" role="switch" class="ovk-switch" name="on" value="1"${m.on ? ' checked' : ''}></label>
      ${kit.button({ label: 'Save', small: true, kind: 'quiet' })}
    </form>`;
}

function recentList(rows) {
    if (!rows.length) return kit.empty({ title: 'No pictures yet', text: 'Pictures OpenVibe draws show here with their task, model and cost.' });
    return `<ol class="ex-img-recent">${rows.map((r) => `<li><span class="ex-img-recent-what"><strong>${esc(r.task ? (NAMES[r.task] || r.task) : (r.service || 'a picture'))}</strong><span class="ovk-muted">${esc(r.model || '')} · ${esc(r.provider || '')}</span></span>`
        + `<span class="ex-img-recent-cost">${r.status === 'ok' ? money(r.cost_usd) : kit.badge(r.status, 'bad')}${r.paid_by === 'person' ? ' ' + kit.badge('their Vibes') : ''}</span>`
        + `<time datetime="${esc(r.at)}">${esc(String(r.at || '').slice(11, 16))} UTC</time></li>`).join('')}</ol>`;
}

function imagesPage({ data = {}, error = null, saved = null } = {}) {
    const b = data.budget || {};
    const tasks = data.tasks || [];
    const models = data.models || [];
    const on = models.filter((m) => m.on).length;
    return `<div class="ex-wrap ex-img">
      ${kit.head({ title: 'Images', sub: 'What OpenVibe’s pictures may cost, which models draw them, and in what order for each job.', icon: 'image' })}
      ${error ? kit.notice({ kind: 'error', text: error }) : ''}${saved ? kit.notice({ kind: 'ok', text: saved }) : ''}
      ${data.budget ? budgetSection(b) : ''}
      ${kit.section({ id: 'tasks', title: 'Jobs', count: tasks.length, icon: 'list',
        note: 'Each job that draws pictures. Free first is the cheapest model first; Best first is the dearest its most-a-picture allows; My order is exactly the order set on Defaults. A job over its day budget draws with free models only.',
        body: tasks.length ? `<div class="ex-img-tasks">${tasks.map((t) => taskCard(t, data.prefer || [])).join('')}</div>` : kit.empty({ title: 'No image jobs', text: 'OpenVibe.AI lists none.' }) })}
      ${kit.section({ id: 'models', title: 'Models', count: `${on} on of ${models.length}`, icon: 'chip',
        note: 'The price is what a picture counts against the budgets (and what a person paying pays before the margin). A model needs a price to be turned on. More models appear here once their provider’s key passes its test on Setup.',
        body: models.length ? `<div class="ex-img-models">${models.map(modelRow).join('')}</div>` : kit.empty({ title: 'No image models yet', text: 'Add an image provider’s key on Setup.' }) })}
      ${kit.section({ id: 'recent', title: 'Last pictures', icon: 'clock', body: recentList(data.recent || []) })}
    </div>`;
}

module.exports = { imagesPage, NAMES };
