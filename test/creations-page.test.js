'use strict';
// What AI can make (/creations, plan 86): the Exchange page shows each OpenVibe.AI creation's type, prerequisites,
// destination and proof, marking entries without a check as not proven yet and never as verified/supported.
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');

const CREATIONS = {
    generated_at: '2026-12-22T12:00:00.000Z',
    count: 3,
    creations: [
        {
            id: 'blog-post', product: 'blog', name: 'Write a blog post', gives: 'A topic and your notes', returns: 'A draft post ready to edit',
            workflow: 'blog.draft_post', task: null, access: { guest: false, signed_in: true, floor_18: false }, costs_coins: true,
            start_url: 'https://openvibe.blog/write/new', artifact_type: 'post',
            prerequisites: [{ code: 'sign_in', text: 'Sign in to OpenVibe' }],
            destination: { product: 'blog', lands_as: 'draft', place: 'Your unlisted draft' },
            evidence: { status: 'verified', check: 'openvibe.blog test/blog-draft.test.js', checked_at: '2026-12-22T10:00:00Z' },
        },
        {
            id: 'meme-caption', product: 'meme', name: 'Caption a meme', gives: 'A meme picture of your own', returns: 'Three caption choices',
            workflow: 'meme.caption', task: null, access: { guest: true, signed_in: true, floor_18: false }, costs_coins: false,
            start_url: 'https://openvibe.meme/new', artifact_type: 'caption',
            prerequisites: [{ code: 'own_item', text: 'Your own meme image' }],
            destination: { product: 'meme', lands_as: 'saved' },
            evidence: { status: 'uncertain' },
        },
        {
            id: 'old-blog', product: 'blog', name: 'Legacy blog helper', gives: 'A topic', returns: 'A draft',
            workflow: 'blog.old', task: null, access: { guest: true, signed_in: true, floor_18: false }, costs_coins: false,
            start_url: 'https://openvibe.blog/write/new', artifact_type: 'article',
        },
    ],
};

const respond = (creations, status = 200) => async (url) => {
    if (String(url).endsWith('/api/v1/creations')) {
        return new Response(JSON.stringify(status === 200 ? creations : { error: 'unavailable' }), { status, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: 'not stubbed' }), { status: 404, headers: { 'content-type': 'application/json' } });
};

function card(html, id) {
    const start = html.indexOf(`id="creation-${id}"`);
    assert.ok(start >= 0, `creation card ${id}`);
    const end = html.indexOf('<article', start + 1);
    return html.slice(start, end < 0 ? undefined : end);
}

(async () => {
    const t = await boot({ aiFetchImpl: respond(CREATIONS) });
    try {
        await check('the page shows type, prerequisites, destination and proof for each creation', async () => {
            const r = await t.get('/creations');
            assert.strictEqual(r.status, 200, r.text);
            assert.ok(r.text.includes('What AI can make'));
            assert.ok(r.text.includes('Write a blog post'));
            const blog = card(r.text, 'blog-post');
            assert.ok(blog.includes('Post'), 'artifact type');
            assert.ok(blog.includes('Sign in to OpenVibe'), 'what you need first');
            assert.ok(blog.includes('saved as your own draft to edit and publish'), 'where the result lands');
            assert.ok(blog.includes('Your unlisted draft'));
            assert.ok(blog.includes('Verified') && blog.includes('openvibe.blog test/blog-draft.test.js'), 'the check shown');
            assert.ok(blog.includes('href="https://openvibe.blog/write/new"'), 'start link');
        });

        await check('uncertain entries are marked not proven yet, never verified or supported', async () => {
            const r = await t.get('/creations');
            assert.strictEqual(r.status, 200, r.text);
            const uncertain = card(r.text, 'meme-caption');
            assert.ok(uncertain.includes('Caption a meme'));
            assert.ok(uncertain.includes('Caption'));
            assert.ok(uncertain.includes('Your own meme image'));
            assert.ok(uncertain.includes('saved in the product as your own'));
            assert.ok(uncertain.includes('Not proven yet'), 'uncertain label');
            assert.ok(!/\bVerified\b/.test(uncertain), 'not marked verified');
            assert.ok(!/supported/i.test(uncertain), 'never shown as supported');
            const legacy = card(r.text, 'old-blog');
            assert.ok(legacy.includes('Not proven yet'), 'missing evidence is not treated as verified');
            assert.ok(!/\bVerified\b/.test(legacy));
        });

        await check('the page handles an unavailable catalogue without inventing creations', async () => {
            const down = await boot({ aiFetchImpl: respond(null, 503) });
            try {
                const r = await down.get('/creations');
                assert.strictEqual(r.status, 200, r.text);
                assert.ok(r.text.includes('What AI can make'));
                assert.ok(r.text.includes('not available right now'));
                assert.ok(!r.text.includes('Write a blog post'));
            } finally {
                await down.close();
            }
        });
    } finally {
        await t.close();
    }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
