'use strict';
/**
 * Plan 156: reading the answers aloud is the person's own choice, made in each chat.
 *
 *   - a new chat, a new group and a chat made before the choice existed stay written: Chat's voice is never asked;
 *   - the old form field (`speak=1`, preselected on the page before this) does not turn the voice on;
 *   - turning it on in one chat reads that chat's answers aloud and no other chat's; turning it off stops it;
 *   - a choice taken back while the answer is written or spoken is honoured: no call, or no sound kept;
 *   - the previous release, which reads only `speak`, keeps every chat written that was not turned on here.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { boot, check, done } = require('./helpers/boot');
const { createFakeAi } = require('./helpers/ai');
const { createFakeActor } = require('./helpers/actor');

(async () => {
    const ai = createFakeAi();
    const actor = createFakeActor();
    const ttsCalls = [];
    // Hooks a check sets: run while the answer is written (inside Actor's turn) or while Chat speaks.
    let duringTurn = null;
    let duringSpeak = null;

    const realTurn = actor.turn.bind(actor);
    actor.turn = async (args) => {
        const out = await realTurn(args);
        if (duringTurn) await duringTurn();
        return out;
    };

    const fetchImpl = async (url, opts = {}) => {
        const u = String(url);
        if (u.includes('/api/tts/speak')) {
            const body = JSON.parse(opts.body || '{}');
            ttsCalls.push(body);
            if (duringSpeak) await duringSpeak();
            const good = { audio: 'QUFB', mime_type: 'audio/mpeg', rate: 48000, voice_id: body.voice || 'default' };
            return { ok: true, status: 200, text: async () => JSON.stringify(good), json: async () => good };
        }
        return await globalThis.fetch(url, opts);
    };

    const t = await boot({ ai, actor, fetchImpl });
    const alice = t.network.addUser('alice');
    const clips = async () => Number((await t.ctx.s.db.prepare('SELECT COUNT(*) AS n FROM exchange_voice_clips').get()).n);
    const consentOf = async (table, id) => (await t.ctx.s.db.prepare('SELECT voice_consent_at FROM ' + table + ' WHERE id = ?').get(id)).voice_consent_at;

    async function newChat(slug) {
        const talk = await t.get('/c/alice/' + slug + '/talk', { as: alice, method: 'POST' });
        assert.strictEqual(talk.status, 303, talk.text.slice(0, 200));
        return String(talk.headers.get('location')).split('/').pop();
    }
    const send = (chatId, form) => t.get('/talk/' + chatId + '/send', { as: alice, form });

    try {
        let ada = null;
        let brenda = null;
        await check('two cards that name a voice', async () => {
            await t.get('/companions/new', { as: alice, form: { name: 'Ada', description: 'A keeper of clocks', personality: 'warm', scenario: 'a workshop', rating: 'everyone', voice: 'gary' } });
            await t.get('/companions/new', { as: alice, form: { name: 'Brenda', description: 'A boatbuilder', personality: 'blunt', scenario: 'a yard', rating: 'everyone', voice: 'brenda' } });
            const mine = await t.ctx.characters.listByOwner(alice.subject);
            ada = mine.find((c) => c.name === 'Ada');
            brenda = mine.find((c) => c.name === 'Brenda');
            assert.ok(ada && brenda);
        });

        let chatId = null;
        await check('a new chat stays written: the voice is not asked, and the page says it is off', async () => {
            chatId = await newChat('ada');
            ttsCalls.length = 0;
            const sent = await send(chatId, { text: 'Hello Ada' });
            assert.strictEqual(sent.status, 303, sent.text.slice(0, 200));
            assert.strictEqual(ttsCalls.length, 0, 'Chat\'s voice was not asked');
            assert.strictEqual(await clips(), 0);
            const page = await t.get('/talk/' + chatId, { as: alice });
            assert.ok(/<option value="off" selected>Keep them written<\/option>/.test(page.text), 'written is what the page shows');
            assert.ok(!/<option value="on" selected>/.test(page.text));
            assert.ok(page.text.includes('Off until you turn it on'));
        });

        await check('the old field, preselected on the page before this change, does not turn it on', async () => {
            ttsCalls.length = 0;
            await send(chatId, { text: 'Still there?', speak: '1' });
            assert.strictEqual(ttsCalls.length, 0);
            assert.strictEqual(await consentOf('exchange_companion_chats', chatId), null);
        });

        await check('a chat made before this change (speak true, no choice) stays written', async () => {
            const old = await newChat('ada');
            await t.ctx.s.db.prepare('UPDATE exchange_companion_chats SET speak = true, voice_consent_at = NULL WHERE id = ?').run(old);
            ttsCalls.length = 0;
            await send(old, { text: 'An old chat' });
            assert.strictEqual(ttsCalls.length, 0);
        });

        await check('turned on in this chat: its answers are read aloud, and the choice is kept', async () => {
            ttsCalls.length = 0;
            await send(chatId, { text: 'Read this one', read_aloud: 'on' });
            assert.strictEqual(ttsCalls.length, 1, 'read aloud once');
            assert.strictEqual(ttsCalls[0].voice, 'gary');
            const at = await consentOf('exchange_companion_chats', chatId);
            assert.ok(at, 'the moment it was turned on is kept');
            await send(chatId, { text: 'And the next' });
            assert.strictEqual(ttsCalls.length, 2, 'the form saying nothing keeps the choice');
            await send(chatId, { text: 'Once more', read_aloud: 'on' });
            assert.strictEqual(String(await consentOf('exchange_companion_chats', chatId)), String(at), 'the first moment stays');
            const page = await t.get('/talk/' + chatId, { as: alice });
            assert.ok(/<option value="on" selected>Read the answers aloud<\/option>/.test(page.text));
        });

        await check('the choice is per chat: another chat with the same card stays written', async () => {
            const other = await newChat('ada');
            ttsCalls.length = 0;
            await send(other, { text: 'A second chat' });
            assert.strictEqual(ttsCalls.length, 0);
        });

        await check('turned off, it stops', async () => {
            ttsCalls.length = 0;
            await send(chatId, { text: 'Quiet now', read_aloud: 'off' });
            assert.strictEqual(ttsCalls.length, 0);
            assert.strictEqual(await consentOf('exchange_companion_chats', chatId), null);
        });

        await check('turned off while the answer was written: the words never go to the voice', async () => {
            await send(chatId, { text: 'On again', read_aloud: 'on' });
            ttsCalls.length = 0;
            duringTurn = () => t.ctx.companionChats.settings(alice.subject, chatId, { speak: false });
            await send(chatId, { text: 'Taken back mid-answer' });
            duringTurn = null;
            assert.strictEqual(ttsCalls.length, 0, 'the choice is read again before the words go out');
        });

        await check('turned off while the voice spoke: the sound is not kept', async () => {
            await send(chatId, { text: 'On again', read_aloud: 'on' });
            const before = await clips();
            duringSpeak = () => t.ctx.companionChats.settings(alice.subject, chatId, { speak: false });
            await send(chatId, { text: 'Taken back mid-sound' });
            duringSpeak = null;
            assert.strictEqual(await clips(), before, 'no sound kept after the person said no');
        });

        let groupId = null;
        await check('a new group chat stays written, and the old field does not turn it on', async () => {
            const body = 'title=Crew&mode=round_robin&turns=1&members=' + encodeURIComponent(ada.id) + '&members=' + encodeURIComponent(brenda.id);
            const made = await t.get('/groups/new', { as: alice, method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
            groupId = String(made.headers.get('location')).split('/').pop();
            ttsCalls.length = 0;
            await t.get('/talk/group/' + groupId + '/send', { as: alice, form: { text: 'Morning' } });
            await t.get('/talk/group/' + groupId + '/settings', { as: alice, form: { mode: 'round_robin', turns: '1', speak: '1' } });
            await t.get('/talk/group/' + groupId + '/send', { as: alice, form: { text: 'Morning again' } });
            assert.strictEqual(ttsCalls.length, 0);
            const page = await t.get('/talk/group/' + groupId, { as: alice });
            assert.ok(/<option value="off" selected>Keep them written<\/option>/.test(page.text));
        });

        await check('a group turned on reads each answer in its own voice; turned off, it stops', async () => {
            await t.get('/talk/group/' + groupId + '/settings', { as: alice, form: { mode: 'round_robin', turns: '1', read_aloud: 'on' } });
            ttsCalls.length = 0;
            await t.get('/talk/group/' + groupId + '/send', { as: alice, form: { text: 'Say it out loud' } });
            assert.deepStrictEqual(ttsCalls.map((c) => c.voice).sort(), ['brenda', 'gary']);
            await t.get('/talk/group/' + groupId + '/settings', { as: alice, form: { mode: 'round_robin', turns: '1' } });
            assert.ok(await consentOf('exchange_group_chats', groupId), 'a save that says nothing keeps the choice');
            await t.get('/talk/group/' + groupId + '/settings', { as: alice, form: { mode: 'round_robin', turns: '1', read_aloud: 'off' } });
            ttsCalls.length = 0;
            await t.get('/talk/group/' + groupId + '/send', { as: alice, form: { text: 'Quiet' } });
            assert.strictEqual(ttsCalls.length, 0);
        });

        await check('a group turned off between two answers: the second character is not read aloud', async () => {
            await t.get('/talk/group/' + groupId + '/settings', { as: alice, form: { mode: 'round_robin', turns: '1', read_aloud: 'on' } });
            ttsCalls.length = 0;
            duringSpeak = () => t.ctx.groups.settings(alice.subject, groupId, { speak: false });
            await t.get('/talk/group/' + groupId + '/send', { as: alice, form: { text: 'Both of you' } });
            duringSpeak = null;
            assert.strictEqual(ttsCalls.length, 1, 'the voice is asked for the first answer only');
        });
        // The previous release, beside this one (the switch-over, a rollback in the N-1 window), decides by `speak`
        // alone: it read a chat aloud whenever `speak !== false` (server/http/companions.js before plan 156).
        const previousReleaseSpeaks = (row) => row.speak !== false;
        const rowOf = async (table, id) => t.ctx.s.db.prepare('SELECT speak, voice_consent_at FROM ' + table + ' WHERE id = ?').get(id);

        await check('the previous release beside this one keeps a chat and a group made here written', async () => {
            const fresh = await newChat('ada');
            assert.strictEqual(previousReleaseSpeaks(await rowOf('exchange_companion_chats', fresh)), false, 'a new chat is written in the previous release too');
            const body = 'title=Pair&mode=round_robin&turns=1&members=' + encodeURIComponent(ada.id) + '&members=' + encodeURIComponent(brenda.id);
            const made = await t.get('/groups/new', { as: alice, method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
            const pair = String(made.headers.get('location')).split('/').pop();
            assert.strictEqual(previousReleaseSpeaks(await rowOf('exchange_group_chats', pair)), false, 'a new group is written in the previous release too');
            await t.get('/talk/group/' + pair + '/settings', { as: alice, form: { mode: 'round_robin', turns: '1', read_aloud: 'on' } });
            assert.strictEqual(previousReleaseSpeaks(await rowOf('exchange_group_chats', pair)), true, 'a yes given here is a yes there');
        });

        await check('a chat and a group made before this change: written in both releases, a yes given since kept', async () => {
            const old = await newChat('ada');
            const chosen = await newChat('ada');
            await t.ctx.s.db.prepare('UPDATE exchange_companion_chats SET speak = true, voice_consent_at = NULL WHERE id = ?').run(old);
            await t.ctx.s.db.prepare('UPDATE exchange_companion_chats SET speak = true, voice_consent_at = now() WHERE id = ?').run(chosen);
            await t.ctx.s.db.prepare('UPDATE exchange_group_chats SET speak = true, voice_consent_at = NULL WHERE id = ?').run(groupId);
            await t.asOwner(fs.readFileSync(path.join(__dirname, '..', 'migrations', '0018_voice_written_default.sql'), 'utf8'));
            assert.strictEqual(previousReleaseSpeaks(await rowOf('exchange_companion_chats', old)), false, 'an old chat nobody turned on is written');
            assert.strictEqual(previousReleaseSpeaks(await rowOf('exchange_group_chats', groupId)), false, 'an old group nobody turned on is written');
            const kept = await rowOf('exchange_companion_chats', chosen);
            assert.ok(kept.voice_consent_at && previousReleaseSpeaks(kept), 'a chat turned on keeps its yes');
        });
    } finally {
        await t.close();
    }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
