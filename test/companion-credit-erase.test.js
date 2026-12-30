'use strict';
/**
 * When a person's account is erased, their name leaves the credit on other people's remixes (plan 156).
 *
 * A remix credits the person who made the character first, by their handle, on its page and inside its exported card.
 * Their own cards go with the account; the remixes stay with the people who made them, and their credit then names
 * "a deleted account". A remix keeps whose account it credits (original_owner) so the erase can find it; a remix made
 * before that column existed gets it from migration 0016, and one whose credited person was erased before it is
 * blanked there. A card its maker gave away keeps their handle as its address until their erase, which moves it to one
 * that names nobody.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDb } = require('openvibe-sdk/db');
const { ids } = require('openvibe-contracts');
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

        await check("the remixer's account export names the first creator by handle, never by their account", async () => {
            for (const who of [bob, carol]) {
                const part = await t.ctx.accountData.exportPart(who.subject);
                const file = part.files.find((f) => f.name === 'characters.json');
                assert.ok(file, 'characters.json is exported');
                const text = JSON.stringify(file.content);
                assert.ok(text.includes('"original_author":"alice"'), 'the credit, by handle');
                assert.ok(!text.includes(alice.subject), "alice's account is not in the remixer's export");
                assert.ok(!text.includes('original_owner'), 'nor the column that holds it');
            }
        });

        await check('a remix made before this change finds its credited account through the migration', async () => {
            legacy = await t.ctx.characters.create({ owner: carol.subject, handle: 'carol', name: 'Old Ada', remix_of: ada.id, original_author: 'alice' });
            assert.strictEqual(legacy.original_owner, null);
            // Another person's remix crediting a living account, made before too: it is not touched by alice's erase.
            assert.strictEqual((await t.get('/companions/new', { as: dave, form: { ...FORM, name: 'Dot' } })).status, 303);
            const dot = (await cardsOf(dave))[0];
            other = await t.ctx.characters.create({ owner: bob.subject, handle: 'bob', name: 'Old Dot', remix_of: dot.id, original_author: 'dave' });
            await t.asOwner(fs.readFileSync(MIGRATION, 'utf8'));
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
            await t.asOwner(fs.readFileSync(MIGRATION, 'utf8'));
            const after = await t.ctx.characters.get(bob.subject, orphan.id);
            assert.strictEqual(after.original_author, GONE, 'no card has that handle any more: the account was erased');
            assert.strictEqual(after.original_owner, null);
            const kept = await t.ctx.characters.get(bob.subject, other.id);
            assert.strictEqual(kept.original_author, GONE, 'dave was erased above, so his credit went then');
        });

        await check('a card given to somebody else keeps crediting its maker: their erase blanks the remix, not the new owner', async () => {
            const gina = t.network.addUser('gina');
            const hal = t.network.addUser('hal');
            const ivan = t.network.addUser('ivan');
            people.push(gina, hal, ivan);
            const api = (user, p, json) => t.get('/api/v1/character/' + p, { as: user, method: 'POST', headers: { 'x-requested-with': 'fetch' }, json });
            assert.strictEqual((await t.get('/companions/new', { as: gina, form: { ...FORM, name: 'Gem' } })).status, 303);
            const gem = (await cardsOf(gina))[0];
            await share(gem);
            const asked = await api(gina, gem.id + '/share/transfer', { to: { type: 'user', id: hal.subject } });
            assert.strictEqual(asked.status, 201, asked.text);
            const took = await api(hal, gem.id + '/share/transfer/accept', { transfer_id: asked.json().transfer.id });
            assert.strictEqual(took.status, 200, took.text);
            const given = await t.ctx.characters.get(hal.subject, gem.id);
            assert.ok(given, "the card is hal's now");
            assert.strictEqual(given.handle, 'gina', "and keeps its maker's handle");
            assert.strictEqual(given.original_owner, gina.subject, "and its maker's account");

            assert.strictEqual((await remix(ivan, 'gina', 'gem')).status, 303);
            const copy = (await cardsOf(ivan)).find((c) => c.remix_of === gem.id);
            assert.strictEqual(copy.original_author, 'gina');
            assert.strictEqual(copy.original_owner, gina.subject, 'the credit names gina, so it is linked to gina, not to hal');

            await t.ctx.accountData.erase([gina.subject]);
            const after = await t.ctx.characters.get(ivan.subject, copy.id);
            assert.strictEqual(after.original_author, GONE, "gina's erase blanks the remix's credit");
            assert.strictEqual(after.creator, GONE);
            assert.strictEqual(after.original_owner, null);
            const kept = await t.ctx.characters.get(hal.subject, gem.id);
            assert.ok(kept, 'the card stays with hal');
            assert.strictEqual(kept.original_owner, null);
            assert.strictEqual((await t.ctx.characters.creditOf(kept)).creator, GONE, "the card hal was given no longer credits gina");
            assert.strictEqual(kept.handle, 'a-deleted-account-' + gem.id.slice(4).toLowerCase(), "nor is gina's handle its address any more");

            assert.strictEqual((await t.get('/companions/' + gem.id + '/share', { as: hal, form: { audience: 'public', allow_remix: '1' } })).status < 400, true);
            assert.strictEqual((await t.get('/c/gina/gem')).status, 404, 'the old address names nobody now');
            const page = await t.get('/c/' + kept.handle + '/gem');
            assert.strictEqual(page.status, 200, page.text);
            assert.ok(page.text.includes('by <span>' + GONE + '</span>'), 'the page says a deleted account');
            assert.ok(!/\bgina\b/.test(page.text), "gina's name is nowhere on the card hal was given");
            const gallery = await t.get('/companions');
            assert.ok(gallery.text.includes('ex-card-tile-by">' + GONE + '<'), 'its gallery tile says a deleted account');
            assert.ok(!/\bgina\b/.test(gallery.text), 'nor in the gallery');
            const note = (await t.ctx.accountData.exportPart(hal.subject)).note;
            assert.ok(note.includes('gave away moves to an address without their name') && note.endsWith('erased there.'), 'the deletion note says so, whole: ' + note);

            assert.strictEqual((await remix(ivan, kept.handle, 'gem')).status, 303);
            const later = (await cardsOf(ivan)).filter((c) => c.remix_of === gem.id).find((c) => c.id !== copy.id);
            assert.ok(later, 'a second remix of the card hal was given');
            assert.strictEqual(later.original_author, GONE, 'a remix made after the erase does not name gina');
            assert.strictEqual(later.original_owner, null, 'nor is it linked to hal, who did not make the character');
        });

        await check('a remix that commits while the erase is blanking credits (the erase waited for its source) is blanked too', async () => {
            const jo = t.network.addUser('jo');
            const kim = t.network.addUser('kim');
            people.push(jo, kim);
            assert.strictEqual((await t.get('/companions/new', { as: jo, form: { ...FORM, name: 'Jet' } })).status, 303);
            const jet = (await cardsOf(jo))[0];
            await share(jet);
            assert.strictEqual((await remix(bob, 'jo', 'jet')).status, 303);
            const bobsJet = (await cardsOf(bob)).find((c) => c.remix_of === jet.id);
            assert.strictEqual(bobsJet.original_owner, jo.subject);
            // kim's remix of bob's copy read that copy FOR SHARE before the erase's credit UPDATE began, so the UPDATE
            // waited for it and kim's row committed after the UPDATE's snapshot: in this one-connection database it is
            // written right after that statement, inside the erase, exactly as kim's remix computed it.
            const tx = db.tx;
            let late = null;
            db.tx = (fn, opts) => tx.call(db, (h) => fn(new Proxy(h, {
                get(target, key) {
                    const v = target[key];
                    if (key !== 'exec') return typeof v === 'function' ? v.bind(target) : v;
                    return async (q, params) => {
                        const out = await v.call(target, q, params);
                        if (!late && /^UPDATE "exchange_characters" SET "original_owner" = NULL/.test(String(q))) {
                            late = await t.ctx.characters.create({ owner: kim.subject, handle: 'kim', name: 'Jet', remix_of: bobsJet.id, original_author: 'jo', creator: 'jo', original_owner: jo.subject });
                        }
                        return out;
                    };
                },
            })), opts);
            try { await t.ctx.accountData.erase([jo.subject]); } finally { db.tx = tx; }
            assert.ok(late, "kim's remix was written during the erase");
            const after = await t.ctx.characters.get(kim.subject, late.id);
            assert.strictEqual(after.original_author, GONE, "jo's name is not left on kim's remix");
            assert.strictEqual(after.creator, GONE);
            assert.strictEqual(after.original_owner, null);
        });

        await check('a remix holds every card it reads its credit from, the older ones of a remix from before 0015 too', async () => {
            const lee = t.network.addUser('lee');
            const mo = t.network.addUser('mo');
            people.push(lee, mo);
            assert.strictEqual((await t.get('/companions/new', { as: lee, form: { ...FORM, name: 'Kit' } })).status, 303);
            const kit = (await cardsOf(lee))[0];
            // Two remixes from before 0015 (creator NULL): the credit is read by walking back to lee's card.
            const one = await t.ctx.characters.create({ owner: mo.subject, handle: 'mo', name: 'Kit', slug: 'kit-one', remix_of: kit.id, original_author: 'lee', original_owner: lee.subject });
            const two = await t.ctx.characters.create({ owner: mo.subject, handle: 'mo', name: 'Kit', slug: 'kit-two', remix_of: one.id, original_author: 'mo', original_owner: mo.subject });
            await t.get('/companions/' + two.id + '/share', { as: mo, form: { audience: 'public', allow_remix: '1' } });
            const prepare = db.prepare;
            const reads = [];
            db.prepare = (q) => {
                if (/FROM exchange_characters WHERE id = \?/.test(q)) reads.push(q);
                return prepare.call(db, q);
            };
            let r;
            try { r = await remix(carol, 'mo', two.slug); } finally { db.prepare = prepare; }
            assert.strictEqual(r.status, 303, r.text);
            const copy = (await cardsOf(carol)).find((c) => c.remix_of === two.id);
            assert.strictEqual(copy.original_author, 'lee');
            assert.strictEqual(copy.original_owner, lee.subject);
            const held = reads.filter((q) => /FOR SHARE/.test(q));
            // The source, mo's first remix and lee's card: an erase of lee that deletes lee's card waits for this copy.
            assert.ok(held.length >= 3, 'every card on the way is read FOR SHARE: ' + JSON.stringify(reads));
        });

        await check('the migration, on a database made by the migrations before it: given-away cards and accounts erased earlier', async () => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exchange-0016-'));
            const own = path.dirname(MIGRATION);
            for (const f of fs.readdirSync(own).filter((n) => /^\d{4}_.*\.sql$/.test(n) && n < path.basename(MIGRATION))) fs.copyFileSync(path.join(own, f), path.join(dir, f));
            const old = createDb({ pglite: true, service: 'exchange-0016-test', log: { log() {}, warn() {}, error() {}, info() {} } });
            try {
                await old.migrate({ dir, log: { log() {}, warn() {}, error() {}, info() {} } });
                const usr = () => ids.newId('user');
                const [maker, given, remixer, gone, keeper, other] = [usr(), usr(), usr(), usr(), usr(), usr()];
                const card = async (id, owner, handle, slug, extra = {}) => old.exec(
                    'INSERT INTO exchange_characters (id, owner, handle, slug, name, remix_of, original_author, creator) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
                    [id, owner, handle, slug, 'Card', extra.remix_of || null, extra.original_author || null, extra.creator || null]);
                const giveAway = async (id, from, to) => {
                    await old.exec("INSERT INTO shares (service, kind, resource_id, owner_subject, audience) VALUES ('exchange', 'character', $1, $2::jsonb, 'public')", [id, JSON.stringify({ type: 'user', id: to })]);
                    await old.exec(`INSERT INTO share_transfers (id, service, kind, resource_id, from_subject, to_subject, requested_at, expires_at, state)
                        VALUES (gen_random_uuid(), 'exchange', 'character', $1, $2::jsonb, $3::jsonb, now() - interval '1 day', now(), 'accepted')`,
                    [id, JSON.stringify({ type: 'user', id: from }), JSON.stringify({ type: 'user', id: to })]);
                };
                // maker's card, given to `given`, remixed by `remixer` before this change.
                await card('exc_00000000000000000000000001', given, 'maker', 'one');
                await giveAway('exc_00000000000000000000000001', maker, given);
                await card('exc_00000000000000000000000002', remixer, 'remixer', 'one', { remix_of: 'exc_00000000000000000000000001', original_author: 'maker', creator: 'maker' });
                // gone's card, given to `keeper`; gone's account was erased later (its own cards went, the deletion is on record).
                await card('exc_00000000000000000000000003', keeper, 'gone', 'two');
                await giveAway('exc_00000000000000000000000003', gone, keeper);
                await card('exc_00000000000000000000000004', other, 'other', 'two', { remix_of: 'exc_00000000000000000000000003', original_author: 'gone', creator: 'gone' });
                await old.exec("INSERT INTO account_data_events (id, kind, subject) VALUES ('del_0016_test', 'deletion', $1)", [gone]);
                // ned's card was remixed, then ned's account was erased with the card; a later person took the handle `ned`
                // and made a card under it after the remix. That card is not the one the remix credits.
                const later = usr();
                await card('exc_00000000000000000000000005', remixer, 'remixer', 'three', { remix_of: 'exc_0000000000000000000000000N', original_author: 'ned', creator: 'ned' });
                await old.exec("INSERT INTO exchange_characters (id, owner, handle, slug, name, created_at) VALUES ('exc_00000000000000000000000006', $1, 'ned', 'three', 'Card', now() + interval '1 hour')", [later]);

                await old.exec(fs.readFileSync(MIGRATION, 'utf8'));
                const row = (id) => old.maybe('SELECT original_author, creator, original_owner FROM exchange_characters WHERE id = $1', [id]);
                assert.strictEqual((await row('exc_00000000000000000000000001')).original_owner, maker, 'a given-away card keeps its maker');
                assert.deepStrictEqual(await row('exc_00000000000000000000000002'), { original_author: 'maker', creator: 'maker', original_owner: maker }, 'the remix is linked to the maker, not to who holds the card now');
                assert.deepStrictEqual(await row('exc_00000000000000000000000004'), { original_author: GONE, creator: GONE, original_owner: null }, 'the erased maker of a given-away card is not credited');
                assert.deepStrictEqual(await row('exc_00000000000000000000000003'), { original_author: GONE, creator: GONE, original_owner: null }, 'nor on the card that was given away');
                const handleOf = async (id) => (await old.maybe('SELECT handle FROM exchange_characters WHERE id = $1', [id])).handle;
                assert.strictEqual(await handleOf('exc_00000000000000000000000003'), 'a-deleted-account-00000000000000000000000003', "and that card's address no longer has gone's handle");
                assert.strictEqual(await handleOf('exc_00000000000000000000000001'), 'maker', "a living maker's given-away card keeps its address");
                assert.deepStrictEqual(await row('exc_00000000000000000000000005'), { original_author: GONE, creator: GONE, original_owner: null }, 'a handle taken again after the remix does not keep the erased name');
                assert.strictEqual(await handleOf('exc_00000000000000000000000006'), 'ned', "the later person's own card is untouched");
                await old.exec(fs.readFileSync(MIGRATION, 'utf8'));
                assert.strictEqual((await row('exc_00000000000000000000000002')).original_owner, maker, 'safe to run again');
            } finally {
                await old.close();
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });
    } finally { await t.close(); }
    done();
})();
