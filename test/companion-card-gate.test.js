'use strict';
/**
 * A character card is private by default, and its creator decides who may copy it (plan 156).
 *
 * The card's page already kept a private or 18+ card to itself; remix, export and "Talk to" each read the card by
 * its address too, and they now go through the same gate. A remix credits the person who made the character first,
 * on its page and inside the exported card.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const { createFakeActor } = require('./helpers/actor');

const FORM = {
    name: 'Ada',
    description: 'A keeper of clocks',
    personality: 'precise, warm',
    scenario: 'a workshop full of clocks',
    first_message: 'Good day. What needs winding?',
    tags: 'clock',
    rating: 'everyone',
};

(async () => {
    const t = await boot({ ai: createFakeAi(), actor: createFakeActor() });
    const alice = t.network.addUser('alice');
    const bob = t.network.addUser('bob');
    const carol = t.network.addUser('carol');
    const cardsOf = (user) => t.ctx.characters.listByOwner(user.subject);
    const chatsOf = (user) => t.ctx.companionChats.list(user.subject);
    let adaId = null;

    try {
        await check('a new card is private, and its remix switch alone does not open it to a copy', async () => {
            const made = await t.get('/companions/new', { as: alice, form: FORM });
            assert.strictEqual(made.status, 303, made.text);
            const ada = (await cardsOf(alice))[0];
            adaId = ada.id;
            assert.strictEqual(ada.audience, 'private');
            assert.strictEqual(ada.allow_remix, true, 'remixing is on by default, so only privacy keeps it in');
            const r = await t.get('/c/alice/ada/remix', { as: bob, method: 'POST' });
            assert.strictEqual(r.status, 403, r.text);
            assert.ok(!r.text.includes('A keeper of clocks'), 'the refusal does not show the card');
            assert.strictEqual((await cardsOf(bob)).length, 0, 'no copy was made');
        });

        await check('a private card does not export to anybody else, signed in or not', async () => {
            for (const as of [bob, undefined]) {
                const out = await t.get('/companions/' + adaId + '/export?format=json&handle=alice&slug=ada', { as });
                assert.strictEqual(out.status, 403, out.text);
                assert.ok(!out.text.includes('A keeper of clocks'), 'not a word of the card');
                assert.ok(!/attachment/.test(out.headers.get('content-disposition') || ''));
            }
            const png = await t.get('/companions/' + adaId + '/export?format=png&handle=alice&slug=ada', { as: bob });
            assert.strictEqual(png.status, 403);
            const mine = await t.get('/companions/' + adaId + '/export?format=json', { as: alice });
            assert.strictEqual(mine.status, 200, 'the creator exports their own card');
            assert.strictEqual(JSON.parse(mine.text).data.creator, 'alice');
        });

        await check('"Talk to" on a private card makes no chat for anybody else', async () => {
            const r = await t.get('/c/alice/ada/talk', { as: bob, method: 'POST' });
            assert.strictEqual(r.status, 403, r.text);
            assert.strictEqual((await chatsOf(bob)).length, 0, "the card's name is not in bob's chat list");
        });

        await check('an 18+ card is not copied or exported by an account without the 18+ confirmation', async () => {
            const made = await t.get('/companions/new', { as: alice, form: { ...FORM, name: 'Late', rating: 'adult', age: '30' } });
            assert.strictEqual(made.status, 303, made.text);
            const late = (await cardsOf(alice)).find((c) => c.name === 'Late');
            await t.get('/companions/' + late.id + '/share', { as: alice, form: { audience: 'public', allow_remix: '1' } });
            const r = await t.get('/c/alice/late/remix', { as: bob, method: 'POST' });
            assert.strictEqual(r.status, 403);
            assert.ok(r.text.includes('18+'));
            const out = await t.get('/companions/' + late.id + '/export?format=json&handle=alice&slug=late');
            assert.strictEqual(out.status, 403);
            assert.ok(!out.text.includes('A keeper of clocks'));
            assert.strictEqual((await cardsOf(bob)).length, 0);
        });

        await check('an address and an id that do not match export nothing', async () => {
            const late = (await cardsOf(alice)).find((c) => c.name === 'Late');
            await t.get('/companions/' + adaId + '/share', { as: alice, form: { audience: 'public', allow_remix: '1' } });
            const out = await t.get('/companions/' + late.id + '/export?format=json&handle=alice&slug=ada', { as: bob });
            assert.strictEqual(out.status, 404, out.text);
            const bare = await t.get('/companions/' + adaId + '/export?format=json', { as: bob });
            assert.strictEqual(bare.status, 404, 'somebody else exports by the address, not by a bare id');
        });

        await check('a shared card exports with its creator, by the link on its page', async () => {
            const page = await t.get('/c/alice/ada', { as: bob });
            assert.strictEqual(page.status, 200, page.text);
            const href = (page.text.match(/href="([^"]*export\?format=json[^"]*)"/) || [])[1];
            assert.ok(href, 'the page links an export');
            const out = await t.get(href.replace(/&amp;/g, '&'), { as: bob });
            assert.strictEqual(out.status, 200, out.text);
            assert.strictEqual(JSON.parse(out.text).data.creator, 'alice');
        });

        await check('a remix of a remix still credits the first creator, on its page and in its export', async () => {
            const first = await t.get('/c/alice/ada/remix', { as: bob, method: 'POST' });
            assert.strictEqual(first.status, 303, first.text);
            const copy = (await cardsOf(bob))[0];
            assert.strictEqual(copy.original_author, 'alice');
            assert.strictEqual(copy.audience, 'private', 'a remix starts private too');
            const own = await t.get(first.headers.get('location'), { as: bob });
            assert.ok(own.text.includes('remix of a character by <span class="ex-companion-credit">alice</span>'), 'the credit is on the page');
            await t.get('/companions/' + copy.id + '/share', { as: bob, form: { audience: 'public', allow_remix: '1' } });
            const second = await t.get('/c/bob/ada/remix', { as: carol, method: 'POST' });
            assert.strictEqual(second.status, 303, second.text);
            const again = (await cardsOf(carol))[0];
            assert.strictEqual(again.original_author, 'alice', 'not bob, who copied it');
            assert.strictEqual(again.remix_of, copy.id);
            const out = await t.get('/companions/' + copy.id + '/export?format=json&handle=bob&slug=ada', { as: carol });
            assert.strictEqual(out.status, 200, out.text);
            const data = JSON.parse(out.text).data;
            assert.strictEqual(data.creator, 'alice', 'the exported card names the first creator');
            assert.strictEqual(data.extensions.openvibe.remixed_by, 'bob');
        });

        await check('remixing off: no copy and no export for anybody else, and no export link', async () => {
            await t.get('/companions/' + adaId + '/share', { as: alice, form: { audience: 'public' } });
            const page = await t.get('/c/alice/ada', { as: carol });
            assert.strictEqual(page.status, 200);
            assert.ok(!page.text.includes('Export JSON'), 'no export link');
            const out = await t.get('/companions/' + adaId + '/export?format=json&handle=alice&slug=ada', { as: carol });
            assert.strictEqual(out.status, 403, out.text);
            assert.ok(out.text.includes('keeps copies'));
            const mine = await t.get('/c/alice/ada', { as: alice });
            assert.ok(mine.text.includes('Export JSON'), 'the creator still exports their own card');
        });

        await check('a deleted card is withdrawn: nobody else opens, copies, exports or talks to it', async () => {
            await t.get('/companions/new', { as: alice, form: { ...FORM, name: 'Gone', description: 'A card about to go' } });
            const gone = (await cardsOf(alice)).find((c) => c.name === 'Gone');
            await t.get('/companions/' + gone.id + '/share', { as: alice, form: { audience: 'public', allow_remix: '1' } });
            assert.strictEqual((await t.get('/c/alice/gone', { as: bob })).status, 200, 'shared before it is deleted');
            const del = await t.get('/companions/' + gone.id + '/delete', { as: alice, method: 'POST' });
            assert.strictEqual(del.status, 303, del.text);
            assert.strictEqual(await t.ctx.sharing.audienceOf('character', gone.id), 'private', 'withdrawn in the sharing system');
            const bobCards = (await cardsOf(bob)).length;
            const bobChats = (await chatsOf(bob)).length;
            assert.strictEqual((await t.get('/c/alice/gone', { as: bob })).status, 403);
            const remix = await t.get('/c/alice/gone/remix', { as: bob, method: 'POST' });
            assert.strictEqual(remix.status, 403, remix.text);
            assert.strictEqual((await cardsOf(bob)).length, bobCards, 'no copy of a deleted card');
            for (const as of [bob, undefined]) {
                const out = await t.get('/companions/' + gone.id + '/export?format=json&handle=alice&slug=gone', { as });
                assert.strictEqual(out.status, 403, out.text);
                assert.ok(!out.text.includes('A card about to go'));
            }
            assert.strictEqual((await t.get('/c/alice/gone/talk', { as: bob, method: 'POST' })).status, 403);
            assert.strictEqual((await chatsOf(bob)).length, bobChats);
        });

        await check('a card with no share row (its registration failed) is still deleted, and stays closed', async () => {
            await t.get('/companions/new', { as: alice, form: { ...FORM, name: 'Orphan' } });
            const orphan = (await cardsOf(alice)).find((c) => c.name === 'Orphan');
            await t.ctx.s.db.prepare("DELETE FROM shares WHERE service = 'exchange' AND kind = 'character' AND resource_id = ?").run(orphan.id);
            const del = await t.get('/companions/' + orphan.id + '/delete', { as: alice, method: 'POST' });
            assert.strictEqual(del.status, 303, del.text);
            assert.strictEqual((await t.get('/c/alice/orphan/remix', { as: bob, method: 'POST' })).status, 403);
        });

        await check('when the sharing system does not take "private" or a delete, the creator is told and nothing claims it', async () => {
            await t.get('/companions/new', { as: alice, form: { ...FORM, name: 'Stuck' } });
            const stuck = (await cardsOf(alice)).find((c) => c.name === 'Stuck');
            await t.get('/companions/' + stuck.id + '/share', { as: alice, form: { audience: 'public', allow_remix: '1' } });
            const setAudience = t.ctx.sharing.setAudience;
            t.ctx.sharing.setAudience = async () => { throw new Error('sharing is down'); };
            try {
                const share = await t.get('/companions/' + stuck.id + '/share', { as: alice, form: { audience: 'private' } });
                assert.strictEqual(share.status, 503, share.text);
                assert.ok(share.text.includes('did not change'));
                const after = (await cardsOf(alice)).find((c) => c.name === 'Stuck');
                assert.strictEqual(after.audience, 'public', 'the column does not say private while the card is still shared');
                assert.strictEqual(after.allow_remix, false, 'switching copies off still holds');
                const del = await t.get('/companions/' + stuck.id + '/delete', { as: alice, method: 'POST' });
                assert.strictEqual(del.status, 503, del.text);
                assert.strictEqual((await cardsOf(alice)).find((c) => c.name === 'Stuck').audience, 'public');
            } finally { t.ctx.sharing.setAudience = setAudience; }
            assert.strictEqual(await t.ctx.sharing.audienceOf('character', stuck.id), 'public');
            const again = await t.get('/companions/' + stuck.id + '/delete', { as: alice, method: 'POST' });
            assert.strictEqual(again.status, 303, 'a retry once it is back withdraws it');
            assert.strictEqual(await t.ctx.sharing.audienceOf('character', stuck.id), 'private');
        });
    } finally { await t.close(); }
    done();
})();
