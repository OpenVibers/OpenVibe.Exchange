'use strict';
/**
 * When a person's account is erased, their name leaves the credit on other people's remixes (plan 156).
 *
 * A remix credits the person who made the character first, by their handle, on its page and inside its exported card.
 * Their own cards go with the account; the remixes stay with the people who made them, and their credit then names
 * "a deleted account". A remix keeps whose account it credits (original_owner) so the erase can find it; a remix made
 * before that column existed gets it from migration 0016, and one whose credited person was erased before it is
 * blanked there.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const { createFakeActor } = require('./helpers/actor');

const FORM = {
    name: 'Ada',
    description: 'A keeper of clocks',
    personality: 'precise, warm',
    scenario: 'a workshop full of clocks',
    first_message: 'Good day. What needs winding?',
    tags: 'clock, brass',
    rating: 'everyone',
};
const GONE = 'a deleted account';
const MIGRATION = path.join(__dirname, '..', 'migrations', '0016_companion_credit_owner.sql');

(async () => {
    const t = await boot({ ai: createFakeAi(), actor: createFakeActor() });
    const alice = t.network.addUser('alice');
    const bob = t.network.addUser('bob');
    const carol = t.network.addUser('carol');
    const dave = t.network.addUser('dave');
    const db = t.ctx.s.db;
    const cardsOf = (user) => t.ctx.characters.listByOwner(user.subject);
    const people = [alice, bob, carol, dave];
    /** Shares a card with everyone, copies allowed, as its owner. */
    const share = (card) => t.get('/companions/' + card.id + '/share', { as: people.find((p) => p.subject === card.owner), form: { audience: 'public', allow_remix: '1' } });
    const remix = (user, handle, slug) => t.get('/c/' + handle + '/' + slug + '/remix', { as: user, method: 'POST' });

    try {
        let ada = null;
        let bobs = null;
        let carols = null;
        let legacy = null;
        let other = null;

        await check('a remix keeps whose account it credits, and a remix of a remix still keeps the first creator', async () => {
            assert.strictEqual((await t.get('/companions/new', { as: alice, form: FORM })).status, 303);
            ada = (await cardsOf(alice))[0];
            assert.deepStrictEqual([...ada.tags].sort(), ['brass', 'clock'], 'a tagged card');
            await share(ada);
            assert.strictEqual((await remix(bob, 'alice', 'ada')).status, 303);
            bobs = (await cardsOf(bob))[0];
            assert.strictEqual(bobs.original_author, 'alice');
            assert.strictEqual(bobs.original_owner, alice.subject);
            await share(bobs);
            assert.strictEqual((await remix(carol, 'bob', 'ada')).status, 303);
            carols = (await cardsOf(carol))[0];
            assert.strictEqual(carols.original_author, 'alice');
            assert.strictEqual(carols.original_owner, alice.subject, 'the first creator, not bob who copied it');
        });

        await check('a remix made before this change finds its credited account through the migration', async () => {
            legacy = await t.ctx.characters.create({ owner: carol.subject, handle: 'carol', name: 'Old Ada', remix_of: ada.id, original_author: 'alice' });
            assert.strictEqual(legacy.original_owner, null);
            // Another person's remix crediting a living account, made before too: it is not touched by alice's erase.
            assert.strictEqual((await t.get('/companions/new', { as: dave, form: { ...FORM, name: 'Dot' } })).status, 303);
            const dot = (await cardsOf(dave))[0];
            other = await t.ctx.characters.create({ owner: bob.subject, handle: 'bob', name: 'Old Dot', remix_of: dot.id, original_author: 'dave' });
            await db.exec(fs.readFileSync(MIGRATION, 'utf8'));
            assert.strictEqual((await t.ctx.characters.get(carol.subject, legacy.id)).original_owner, alice.subject);
            assert.strictEqual((await t.ctx.characters.get(bob.subject, other.id)).original_owner, dave.subject);
        });

        await check("an erase removes the person's own tagged cards and their name from other people's remixes", async () => {
            const out = await t.ctx.accountData.erase([alice.subject]);
            assert.ok(out && out.erased, 'the erase finished');
            assert.strictEqual((await cardsOf(alice)).length, 0, "alice's own cards are erased");
            assert.strictEqual(Number(await db.value('SELECT COUNT(*)::int AS n FROM exchange_character_tags WHERE character_id = $1', [ada.id])), 0, 'their tags go with them');

            const copy = await t.ctx.characters.get(bob.subject, bobs.id);
            assert.ok(copy, "bob's remix stays bob's");
            assert.strictEqual(copy.original_author, GONE);
            assert.strictEqual(copy.original_owner, null);
            const page = await t.get('/c/bob/ada');
            assert.strictEqual(page.status, 200, page.text);
            assert.ok(!page.text.includes('credit">alice<'), 'the erased name is not on the page');
            assert.ok(page.text.includes('remix of a character by <span class="ex-companion-credit">' + GONE + '</span>'), 'the page says a deleted account');
            const exported = await t.get('/companions/' + bobs.id + '/export?format=json&handle=bob&slug=ada');
            assert.strictEqual(exported.status, 200, exported.text);
            assert.strictEqual(JSON.parse(exported.text).data.creator, GONE, 'nor in the exported card');

            for (const card of await cardsOf(carol)) {
                assert.strictEqual(card.original_author, GONE, card.name + ': the remix of a remix, and the remix from before');
                assert.strictEqual(card.original_owner, null, card.name);
            }
            const kept = await t.ctx.characters.get(bob.subject, other.id);
            assert.strictEqual(kept.original_author, 'dave', "a remix crediting somebody else keeps their name");
            assert.strictEqual(kept.original_owner, dave.subject);
        });

        await check('a remix of a remix whose first creator is erased names a deleted account, not the erased handle', async () => {
            assert.strictEqual((await remix(dave, 'bob', 'ada')).status, 303);
            const copy = (await cardsOf(dave)).find((c) => c.remix_of === bobs.id);
            assert.strictEqual(copy.original_author, GONE);
            assert.strictEqual(copy.original_owner, null);
        });

        /** Runs `erase` for `who` right after the page gate let the reader see card `id`, before the copy is written. */
        const eraseInGate = async (id, who, fn) => {
            const canView = t.ctx.sharing.canView;
            let ran = false;
            t.ctx.sharing.canView = async (viewer, kind, at) => {
                const ok = await canView.call(t.ctx.sharing, viewer, kind, at);
                if (!ran && at === id) { ran = true; await t.ctx.accountData.erase([who.subject]); }
                return ok;
            };
            try { return await fn(); } finally {
                t.ctx.sharing.canView = canView;
                assert.ok(ran, 'the erase ran inside the gate');
            }
        };

        await check('a remix written while the credited account is erased reads the credit the erase left', async () => {
            const frank = t.network.addUser('frank');
            people.push(frank);
            assert.strictEqual((await t.get('/companions/new', { as: frank, form: { ...FORM, name: 'Eve' } })).status, 303);
            await share((await t.ctx.characters.listByOwner(frank.subject))[0]);
            assert.strictEqual((await remix(bob, 'frank', 'eve')).status, 303);
            const bobsEve = (await cardsOf(bob)).find((c) => c.name === 'Eve');
            assert.strictEqual(bobsEve.original_owner, frank.subject);
            await share(bobsEve);
            const r = await eraseInGate(bobsEve.id, frank, () => remix(carol, 'bob', 'eve'));
            assert.strictEqual(r.status, 303, r.text);
            const copy = (await cardsOf(carol)).find((c) => c.remix_of === bobsEve.id);
            assert.strictEqual(copy.original_author, GONE, 'not frank, read before the erase');
            assert.strictEqual(copy.creator, GONE);
            assert.strictEqual(copy.original_owner, null);
        });

        await check('a card erased while its remix waited is not copied', async () => {
            assert.strictEqual((await t.get('/companions/new', { as: dave, form: { ...FORM, name: 'Fay' } })).status, 303);
            const fay = (await cardsOf(dave)).find((c) => c.name === 'Fay');
            await share(fay);
            const r = await eraseInGate(fay.id, dave, () => remix(bob, 'dave', 'fay'));
            assert.strictEqual(r.status, 404, r.text);
            assert.ok(!(await cardsOf(bob)).some((c) => c.name === 'Fay'), 'no copy credits the erased account');
        });

        await check('a remix whose credited person was erased before this change is blanked by the migration', async () => {
            const orphan = await t.ctx.characters.create({ owner: bob.subject, handle: 'bob', name: 'Older Ada', remix_of: 'exc_00000000000000000000000000', original_author: 'zed' });
            await db.exec(fs.readFileSync(MIGRATION, 'utf8'));
            const after = await t.ctx.characters.get(bob.subject, orphan.id);
            assert.strictEqual(after.original_author, GONE, 'no card has that handle any more: the account was erased');
            assert.strictEqual(after.original_owner, null);
            const kept = await t.ctx.characters.get(bob.subject, other.id);
            assert.strictEqual(kept.original_author, GONE, 'dave was erased above, so his credit went then');
        });
    } finally { await t.close(); }
    done();
})();
