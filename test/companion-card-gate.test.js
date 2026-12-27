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
    /** A Character Card V3 file posted as a new card, or over an existing one by its edit form. */
    const importCard = (user, data, id = null) => {
        const form = new FormData();
        form.append('import', new Blob([JSON.stringify({ spec: 'chara_card_v3', spec_version: '3.0', data })], { type: 'application/json' }), 'card.json');
        return t.get(id ? '/companions/' + id + '/edit' : '/companions/new', { as: user, method: 'POST', body: form });
    };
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

        await check('a card with no share row whose registration loses a race to "public" is not reported withdrawn while it is open', async () => {
            await t.get('/companions/new', { as: alice, form: { ...FORM, name: 'Raced', description: 'A card in a race' } });
            const raced = (await cardsOf(alice)).find((c) => c.name === 'Raced');
            const unregister = () => t.ctx.s.db.prepare("DELETE FROM shares WHERE service = 'exchange' AND kind = 'character' AND resource_id = ?").run(raced.id);
            await unregister();
            const register = t.ctx.sharing.register;
            // Another write registers the card with everyone just before this one: the private registration conflicts.
            t.ctx.sharing.register = async (viewer, kind, id, audience) => {
                await register(viewer, kind, id, 'public');
                return await register(viewer, kind, id, audience);
            };
            try {
                const del = await t.get('/companions/' + raced.id + '/delete', { as: alice, method: 'POST' });
                assert.strictEqual(del.status, 303, del.text);
                assert.strictEqual(await t.ctx.sharing.audienceOf('character', raced.id), 'private', 'the delete is retried on the row the race made');
                assert.strictEqual((await t.get('/c/alice/raced', { as: bob })).status, 403, 'a stranger does not read a card reported deleted');
                await unregister();
                const setAudience = t.ctx.sharing.setAudience;
                t.ctx.sharing.setAudience = async () => { throw new Error('sharing is down'); };
                try {
                    const stuck = await t.get('/companions/' + raced.id + '/delete', { as: alice, method: 'POST' });
                    assert.strictEqual(stuck.status, 503, 'the stored audience is public, so the delete says it did not take');
                    assert.ok(stuck.text.includes('did not change'));
                    assert.strictEqual(await t.ctx.sharing.audienceOf('character', raced.id), 'public');
                } finally { t.ctx.sharing.setAudience = setAudience; }
            } finally { t.ctx.sharing.register = register; }
        });

        await check('an older remix chain that stored the immediate parent still credits the first creator', async () => {
            const dave = t.network.addUser('dave');
            await t.get('/companions/new', { as: alice, form: { ...FORM, name: 'Tick', description: 'A clock that talks' } });
            const tick = (await cardsOf(alice)).find((c) => c.name === 'Tick');
            await t.get('/companions/' + tick.id + '/share', { as: alice, form: { audience: 'public', allow_remix: '1' } });
            assert.strictEqual((await t.get('/c/alice/tick/remix', { as: bob, method: 'POST' })).status, 303);
            const bobs = (await cardsOf(bob)).find((c) => c.name === 'Tick');
            await t.get('/companions/' + bobs.id + '/share', { as: bob, form: { audience: 'public', allow_remix: '1' } });
            assert.strictEqual((await t.get('/c/bob/tick/remix', { as: carol, method: 'POST' })).status, 303);
            const carols = (await cardsOf(carol)).find((c) => c.name === 'Tick');
            // The row as a remix made before this change left it: the credit named bob, the card it was copied from.
            // The row as a remix made before migration 0015 left it: the credit named bob, the card it was copied from,
            // and there was no creator column to fill.
            await t.ctx.s.db.prepare('UPDATE exchange_characters SET original_author = ?, creator = NULL WHERE id = ?').run('bob', carols.id);
            await t.get('/companions/' + carols.id + '/share', { as: carol, form: { audience: 'public', allow_remix: '1' } });
            const pageOf = await t.get('/c/carol/tick', { as: dave });
            assert.strictEqual(pageOf.status, 200, pageOf.text);
            assert.ok(pageOf.text.includes('remix of a character by <span class="ex-companion-credit">alice</span>'), 'the page names alice');
            assert.ok(!pageOf.text.includes('remix of a character by <span class="ex-companion-credit">bob</span>'), 'not bob');
            const out = await t.get('/companions/' + carols.id + '/export?format=json&handle=carol&slug=tick', { as: dave });
            assert.strictEqual(out.status, 200, out.text);
            assert.strictEqual(JSON.parse(out.text).data.creator, 'alice', 'the export names alice');
            const mine = await t.get('/companions/' + carols.id + '/export?format=json', { as: carol });
            assert.strictEqual(JSON.parse(mine.text).data.creator, 'alice', "and so does carol's own export");
            assert.strictEqual((await t.get('/c/carol/tick/remix', { as: dave, method: 'POST' })).status, 303);
            const daves = (await cardsOf(dave)).find((c) => c.name === 'Tick');
            assert.strictEqual(daves.original_author, 'alice', 'the next remix names alice too');
            assert.strictEqual(daves.remix_of, carols.id);
            // Alice withdraws her card and fills it in private from a file that names somebody else: the older chain
            // still credits the account that made it, not the text she has written since.
            await t.get('/companions/' + tick.id + '/share', { as: alice, form: { audience: 'private' } });
            assert.strictEqual((await importCard(alice, { name: 'Tick', description: 'Now private', creator: 'Hidden Pen' }, tick.id)).status, 303);
            const legacy = await t.get('/companions/' + carols.id + '/export?format=json&handle=carol&slug=tick', { as: dave });
            assert.strictEqual(JSON.parse(legacy.text).data.creator, 'alice', 'the older chain does not read the private edit');
            const legacyPage = await t.get('/c/carol/tick', { as: dave });
            assert.ok(!legacyPage.text.includes('Hidden Pen'), 'nor does its page');
        });

        await check('an imported card leaves again with the creator it named, not the importer', async () => {
            const card = { spec: 'chara_card_v3', spec_version: '3.0', data: { name: 'Seraphina', description: 'A guardian of the glade', creator: 'Glade Maker', tags: ['forest'] } };
            const form = new FormData();
            form.append('import', new Blob([JSON.stringify(card)], { type: 'application/json' }), 'seraphina.json');
            const made = await t.get('/companions/new', { as: bob, method: 'POST', body: form });
            assert.strictEqual(made.status, 303, made.text);
            const sera = (await cardsOf(bob)).find((c) => c.name === 'Seraphina');
            const mine = await t.get('/companions/' + sera.id + '/export?format=json', { as: bob });
            assert.strictEqual(mine.status, 200, mine.text);
            assert.strictEqual(JSON.parse(mine.text).data.creator, 'Glade Maker', 'not bob, who imported it');
            await t.get('/companions/' + sera.id + '/share', { as: bob, form: { audience: 'public', allow_remix: '1' } });
            assert.strictEqual((await t.get('/c/bob/seraphina/remix', { as: carol, method: 'POST' })).status, 303);
            const copy = (await cardsOf(carol)).find((c) => c.name === 'Seraphina');
            const theirs = await t.get('/companions/' + copy.id + '/export?format=json', { as: carol });
            const data = JSON.parse(theirs.text).data;
            assert.strictEqual(data.creator, 'Glade Maker', 'a remix of the import keeps the card\'s own creator');
            assert.strictEqual(data.extensions.openvibe.remixed_by, 'carol');
            const ownPage = await t.get('/c/carol/seraphina', { as: carol });
            assert.ok(ownPage.text.includes('remix of a character by <span class="ex-companion-credit">Glade Maker</span>'), 'the page names the card\'s creator too');
            assert.ok(!ownPage.text.includes('remix of a character by <span class="ex-companion-credit">bob</span>'), 'not bob, who imported it');
            await t.get('/companions/' + copy.id + '/share', { as: carol, form: { audience: 'public', allow_remix: '1' } });
            const shown = await t.get('/c/carol/seraphina', { as: alice });
            assert.ok(shown.text.includes('remix of a character by <span class="ex-companion-credit">Glade Maker</span>'), 'and so does a visitor\'s');
        });

        await check('a remix keeps the credit it was copied with after the source is withdrawn and edited in private', async () => {
            await t.get('/companions/new', { as: alice, form: { ...FORM, name: 'Wren', description: 'A small bird' } });
            const wren = (await cardsOf(alice)).find((c) => c.name === 'Wren');
            await t.get('/companions/' + wren.id + '/share', { as: alice, form: { audience: 'public', allow_remix: '1' } });
            assert.strictEqual((await t.get('/c/alice/wren/remix', { as: bob, method: 'POST' })).status, 303);
            const bobs = (await cardsOf(bob)).find((c) => c.name === 'Wren');
            await t.get('/companions/' + bobs.id + '/share', { as: bob, form: { audience: 'public', allow_remix: '1' } });
            // Alice takes her card back and replaces it, in private, with a file that names a creator of its own.
            await t.get('/companions/' + wren.id + '/share', { as: alice, form: { audience: 'private' } });
            const edit = await importCard(alice, { name: 'Wren', description: 'A private draft', creator: 'Private Pen' }, wren.id);
            assert.strictEqual(edit.status, 303, edit.text);
            assert.strictEqual((await t.ctx.characters.get(alice.subject, wren.id)).creator, 'Private Pen');
            const mine = await t.get('/companions/' + bobs.id + '/export?format=json', { as: bob });
            assert.strictEqual(JSON.parse(mine.text).data.creator, 'alice', "bob's remix exports the credit it was copied with");
            const png = await t.get('/companions/' + bobs.id + '/export?format=png', { as: bob });
            assert.strictEqual(png.status, 200);
            assert.ok(!png.buffer.includes('Private Pen'), 'nor does its PNG carry the private name');
            const pageOf = await t.get('/c/bob/wren', { as: carol });
            assert.ok(pageOf.text.includes('remix of a character by <span class="ex-companion-credit">alice</span>'));
            assert.ok(!pageOf.text.includes('Private Pen'), 'the page does not show the private name');
            // A remix of bob's remix, made after alice's private edit, takes bob's credit, not alice's draft.
            assert.strictEqual((await t.get('/c/bob/wren/remix', { as: carol, method: 'POST' })).status, 303);
            const carols = (await cardsOf(carol)).find((c) => c.name === 'Wren');
            assert.strictEqual(carols.creator, 'alice');
            assert.strictEqual(carols.original_author, 'alice');
            const theirs = await t.get('/companions/' + carols.id + '/export?format=json', { as: carol });
            assert.strictEqual(JSON.parse(theirs.text).data.creator, 'alice');
        });

        await check('a chat list names somebody else\'s card as it was when the chat began, not its private rename', async () => {
            await t.get('/companions/new', { as: alice, form: { ...FORM, name: 'Tower', description: 'A tall one' } });
            const tower = (await cardsOf(alice)).find((c) => c.name === 'Tower');
            await t.get('/companions/' + tower.id + '/share', { as: alice, form: { audience: 'public', allow_remix: '1' } });
            assert.strictEqual((await t.get('/c/alice/tower/talk', { as: bob, method: 'POST' })).status, 303);
            await t.get('/companions/new', { as: bob, form: { ...FORM, name: 'Pip', description: 'Bob\'s own' } });
            const own = await t.get('/c/bob/pip/talk', { as: bob, method: 'POST' });
            assert.strictEqual(own.status, 303, own.text);
            await t.get('/companions/' + tower.id + '/share', { as: alice, form: { audience: 'private' } });
            const renamed = await t.get('/companions/' + tower.id + '/edit', { as: alice, form: { ...FORM, name: 'Hidden Moon' } });
            assert.strictEqual(renamed.status, 303, renamed.text);
            const other = await t.get(own.headers.get('location'), { as: bob });
            assert.strictEqual(other.status, 200, other.text);
            assert.ok(!other.text.includes('Hidden Moon'), "the withdrawn card's new name is not in bob's chat list");
            assert.ok(other.text.includes('Tower'), 'his chat is still listed, by the name it began with');
            assert.ok(other.text.includes('Pip'), 'his own card is listed by its name');
        });

        await check('a permitted chat with somebody else\'s public card opens and answers; withdrawn, it closes', async () => {
            await t.get('/companions/new', { as: alice, form: { ...FORM, name: 'Chime', description: 'A bell that answers' } });
            const chime = (await cardsOf(alice)).find((c) => c.name === 'Chime');
            await t.get('/companions/' + chime.id + '/share', { as: alice, form: { audience: 'public', allow_remix: '1' } });
            const started = await t.get('/c/alice/chime/talk', { as: bob, method: 'POST' });
            assert.strictEqual(started.status, 303, started.text);
            const where = started.headers.get('location');
            assert.ok(/^\/talk\//.test(where), where);
            const open = await t.get(where, { as: bob });
            assert.strictEqual(open.status, 200, open.text);
            assert.ok(open.text.includes('Chime'));
            const sent = await t.get(where + '/send', { as: bob, form: { text: 'Hello, bell.' } });
            assert.strictEqual(sent.status, 303, sent.text);
            assert.strictEqual((await t.get(where, { as: carol })).status, 404, 'somebody else\'s chat is still not yours');
            await t.get('/companions/' + chime.id + '/share', { as: alice, form: { audience: 'private' } });
            const closed = await t.get(where, { as: bob });
            assert.strictEqual(closed.status, 403, closed.text);
            assert.ok(!closed.text.includes('A bell that answers'));
            assert.strictEqual((await t.get(where + '/send', { as: bob, form: { text: 'Still there?' } })).status, 403, 'a withdrawn card is not talked to');
        });

        await check('the gallery counts only the tags of cards it shows: no private tag, no 18+ tag without the confirmation', async () => {
            await t.get('/companions/new', { as: alice, form: { ...FORM, name: 'Hush', tags: 'secretplot' } });
            const late = (await cardsOf(alice)).find((c) => c.name === 'Late');
            await t.ctx.characters.update(alice.subject, late.id, { tags: ['latenight'] });
            await t.get('/companions/new', { as: alice, form: { ...FORM, name: 'Open', tags: 'opentag' } });
            const open = (await cardsOf(alice)).find((c) => c.name === 'Open');
            await t.get('/companions/' + open.id + '/share', { as: alice, form: { audience: 'public', allow_remix: '1' } });
            for (const as of [bob, undefined]) {
                const g = await t.get('/companions', { as });
                assert.strictEqual(g.status, 200);
                assert.ok(g.text.includes('opentag'), 'a public card\'s tag is listed');
                assert.ok(!g.text.includes('secretplot'), 'a private card\'s tag is not');
                assert.ok(!g.text.includes('latenight'), 'an 18+ card\'s tag is not, without the confirmation');
            }
            const tags = await t.ctx.characters.allTags(40);
            assert.ok(!tags.some((x) => x.tag === 'secretplot' || x.tag === 'latenight'));
            assert.ok((await t.ctx.characters.allTags(40, { allowAdult: true })).some((x) => x.tag === 'latenight'));
        });

        await check('a file brought in over a remix replaces its text, never the credit it was copied with', async () => {
            assert.strictEqual((await importCard(alice, { name: 'Quill', description: 'A pen that writes back', creator: 'First Writer' })).status, 303);
            const quill = (await cardsOf(alice)).find((c) => c.name === 'Quill');
            await t.get('/companions/' + quill.id + '/share', { as: alice, form: { audience: 'public', allow_remix: '1' } });
            assert.strictEqual((await t.get('/c/alice/quill/remix', { as: bob, method: 'POST' })).status, 303);
            const bobs = (await cardsOf(bob)).find((c) => c.name === 'Quill');
            assert.strictEqual(bobs.creator, 'First Writer');
            const edit = await importCard(bob, { name: 'Quill', description: 'Bob\'s rewrite', creator: 'Another Writer' }, bobs.id);
            assert.strictEqual(edit.status, 303, edit.text);
            const after = await t.ctx.characters.get(bob.subject, bobs.id);
            assert.strictEqual(after.description, 'Bob\'s rewrite', 'the text is replaced');
            assert.strictEqual(after.creator, 'First Writer', 'the captured creator is not');
            assert.strictEqual(after.original_author, 'alice');
            assert.strictEqual(after.remix_of, quill.id);
            const mine = await t.get('/companions/' + bobs.id + '/export?format=json', { as: bob });
            assert.strictEqual(JSON.parse(mine.text).data.creator, 'First Writer', "bob's export still names the first creator");
            await t.get('/companions/' + bobs.id + '/share', { as: bob, form: { audience: 'public', allow_remix: '1' } });
            const pageOf = await t.get('/c/bob/quill', { as: carol });
            assert.ok(pageOf.text.includes('remix of a character by <span class="ex-companion-credit">First Writer</span>'), pageOf.text);
            assert.ok(!pageOf.text.includes('Another Writer'));
            assert.strictEqual((await t.get('/c/bob/quill/remix', { as: carol, method: 'POST' })).status, 303);
            const carols = (await cardsOf(carol)).find((c) => c.name === 'Quill');
            assert.strictEqual(carols.creator, 'First Writer', 'and the next copy takes it on');
            // A remix made before migration 0015 (no captured creator) does not take one from a file either.
            await t.ctx.s.db.prepare('UPDATE exchange_characters SET creator = NULL WHERE id = ?').run(carols.id);
            assert.strictEqual((await importCard(carol, { name: 'Quill', description: 'Carol\'s rewrite', creator: 'Another Writer' }, carols.id)).status, 303);
            assert.strictEqual((await t.ctx.characters.get(carol.subject, carols.id)).creator, null);
            const theirs = await t.get('/companions/' + carols.id + '/export?format=json', { as: carol });
            assert.notStrictEqual(JSON.parse(theirs.text).data.creator, 'Another Writer');
        });

        await check('an edit of somebody else\'s card changes nothing of it, not even its tags', async () => {
            await t.get('/companions/new', { as: alice, form: { ...FORM, name: 'Lark', tags: 'morning' } });
            const lark = (await cardsOf(alice)).find((c) => c.name === 'Lark');
            const r = await t.get('/companions/' + lark.id + '/edit', { as: bob, form: { ...FORM, name: 'Taken', tags: 'bobwashere' } });
            assert.strictEqual(r.status, 404, r.text);
            const file = await importCard(bob, { name: 'Taken', tags: ['bobfile'] }, lark.id);
            assert.strictEqual(file.status, 404, file.text);
            assert.strictEqual(await t.ctx.characters.update(bob.subject, lark.id, { tags: ['bobstore'] }), null);
            const after = await t.ctx.characters.get(alice.subject, lark.id);
            assert.strictEqual(after.name, 'Lark');
            assert.deepStrictEqual(after.tags, ['morning'], 'her tags are hers');
            assert.deepStrictEqual(await t.ctx.characters.tagsOf(lark.id), ['morning']);
        });
    } finally { await t.close(); }
    done();
})();
