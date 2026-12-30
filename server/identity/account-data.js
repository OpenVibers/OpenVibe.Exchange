'use strict';

/**
 * Account export and deletion → Exchange (ADR-033; openvibe-sdk/account-data).
 *
 * v1 rows (kept read-only since the remake) are still exported and their listings anonymised and closed, as they
 * were promised when they were written. The new rows are the person's chats, their messages and their 18+
 * confirmation; those are erased outright.
 */
const { createAccountData, TOPICS } = require('openvibe-sdk/account-data');

const LISTING_COLUMNS = [
    'id', 'slug', 'title', 'kind', 'mode', 'summary', 'description', 'wants', 'license', 'license_url', 'version',
    'creator', 'status', 'closed_reason', 'revision', 'listed_at', 'closed_at', 'created_at', 'updated_at',
];

const CHARACTER_COLUMNS = [
    'id', 'owner', 'handle', 'slug', 'name', 'description', 'personality', 'scenario', 'first_message', 'example_dialogue',
    'avatar_url', 'tags', 'rating', 'age', 'model', 'voice', 'audience', 'allow_remix', 'share_id', 'remix_of',
    'original_author', 'creator', 'created_at', 'updated_at',
];
const DELETED = 'a deleted account';
// The address of a card whose maker's account is erased: 'a-deleted-account-' and its own id (exc_ + 26), as in 0016.
const MOVED_HANDLE = "'a-deleted-account-' || lower(substr(id, 5))";

const TABLES = [
    { table: 'exchange_listings', subject: 'owner', value: (usr) => usr, file: 'listings.json', columns: LISTING_COLUMNS, erase: { anonymize: { creator: 'a deleted maker' } } },
    { table: 'exchange_installs', subject: 'subject', value: (usr) => usr, file: 'installs.json', erase: 'delete' },
    { table: 'exchange_sandbox_trials', subject: 'subject', value: (usr) => usr, file: 'sandbox-trials.json', erase: 'delete' },
    { table: 'exchange_offers', subject: 'from_subject', value: (usr) => usr, file: 'offers.json', erase: 'delete' },
    { table: 'exchange_chats', subject: 'owner', value: (usr) => usr, file: 'chats.json', erase: 'delete' },
    { table: 'exchange_chat_messages', subject: 'owner', value: (usr) => usr, file: 'chat-messages.json', erase: 'delete' },
    // A sealed chat's envelope is exported as it is stored (base64 ciphertext: only the person's Locker opens it) and
    // erased with the chat it belongs to. Its plaintext was never here.
    { table: 'exchange_chat_seals', subject: 'owner', value: (usr) => usr, file: 'chat-seals.json', erase: 'delete' },
    { table: 'exchange_adult_confirmations', subject: 'subject', value: (usr) => usr, file: 'adult-confirmation.json', erase: 'delete' },
    // The Arena (2026-11-06): the rounds this person asked for and the votes they cast are theirs. A vote
    // goes first, then its round (the vote also cascades from the round).
    { table: 'exchange_arena_votes', subject: 'owner', value: (usr) => usr, file: 'arena-votes.json', erase: 'delete' },
    { table: 'exchange_arena_rounds', subject: 'owner', value: (usr) => usr, file: 'arena-rounds.json', erase: 'delete' },
    // A reader's remark on a comparison (openvibe.compare, plan 300): a signed-in person's pending benchmark
    // case is theirs, exported and erased with the rest. An anonymous remark has no subject and is not named.
    { table: 'exchange_compare_remarks', subject: 'subject', value: (usr) => usr, file: 'compare-remarks.json', erase: 'delete' },
    // The companions (2026-11-06): a person's characters, their chats and the messages in them are theirs,
    // exactly like the chats above. The messages go first, then the chats, then the characters: a character
    // may be deleted while somebody else's chat still points at it, and that chat keeps its messages.
    { table: 'exchange_companion_messages', subject: 'owner', value: (usr) => usr, file: 'companion-messages.json', erase: 'delete' },
    { table: 'exchange_companion_chats', subject: 'owner', value: (usr) => usr, file: 'companion-chats.json', erase: 'delete' },
    // Every column but original_owner: on a remix that is the account of the person who made the character first,
    // somebody else's, never the remixer's to read (the credit's handle, the public name, is exported).
    { table: 'exchange_characters', subject: 'owner', value: (usr) => usr, file: 'characters.json', columns: CHARACTER_COLUMNS, erase: 'delete' },
    // A remix of their character stays with the person who made the remix; only the credit naming the erased person
    // goes (plan 156). After the delete above, so a remix written meanwhile is waited for and blanked too. Not in the
    // export: those cards are other people's.
    { table: 'exchange_characters', subject: 'original_owner', value: (usr) => usr, file: null, kind: 'companion_remix_credits', erase: { anonymize: { original_author: DELETED, creator: DELETED } } },
    // Memory notes and lorebooks (stages 3 and 4, 2026-11-06). The note TEXT lives in the person's own
    // OpenVibe memory (the M2 store, OpenVibe.AI), which its own account export and deletion carry; Exchange
    // exports and erases the index (kind, pin, who wrote it) and every lorebook entry, which are ours.
    { table: 'exchange_companion_notes', subject: 'owner', value: (usr) => usr, file: 'companion-notes.json', erase: 'delete' },
    { table: 'exchange_lorebook_entries', subject: 'owner', value: (usr) => usr, file: 'lorebook-entries.json', erase: 'delete' },
    { table: 'exchange_lorebooks', subject: 'owner', value: (usr) => usr, file: 'lorebooks.json', erase: 'delete' },
    { table: 'exchange_companion_locks', subject: 'owner', value: (usr) => usr, file: 'companion-locks.json', erase: 'delete' },
    // The group chats (step 5, 2026-11-06): a person's groups, the messages in them and the sound of their
    // answers read aloud are theirs, like the chats above. The messages go first, then the sound, then the
    // groups: the members of a group go with the group itself.
    { table: 'exchange_group_messages', subject: 'owner', value: (usr) => usr, file: 'group-messages.json', erase: 'delete' },
    { table: 'exchange_voice_clips', subject: 'owner', value: (usr) => usr, file: 'voice-clips.json', erase: 'delete' },
    { table: 'exchange_group_chats', subject: 'owner', value: (usr) => usr, file: 'group-chats.json', erase: 'delete' },
    // The person's default audience for new items (design 2026-11-06): what their next chat, card or round starts as.
    { table: 'exchange_share_defaults', subject: 'owner', value: (usr) => usr, file: 'share-defaults.json', erase: 'delete' },
];

function create({ db, log = console } = {}) {
    async function extraErase(t, subjects, { erased, retained, add }) {
        // The credit on other people's remixes, once more and as a statement of its own. The table map's UPDATE reads
        // the rows as they were when it began; a remix copied from a card that UPDATE then had to wait for (the copy
        // holds it FOR SHARE) commits meanwhile and is not among them. This statement reads afresh and blanks it.
        const late = await t.exec('UPDATE exchange_characters SET original_author = $2, creator = $2, original_owner = NULL WHERE original_owner = ANY($1::text[])', [subjects, DELETED]);
        if (Number(late)) add(retained, 'tombstones', Number(late));
        // A card its maker gave away still has the maker's handle as its address and its "by". Its credit was blanked
        // above (only a remix or an erase writes original_author, and this card is no remix), so it moves to an address
        // that names nobody (server/views/companions.js byOf). Its owner keeps it; the old address answers 404.
        await t.exec(`UPDATE exchange_characters SET handle = ${MOVED_HANDLE}, updated_at = now()
            WHERE remix_of IS NULL AND original_author = $1 AND handle <> ${MOVED_HANDLE}`, [DELETED]);

        // The sharing system's own rows (openvibe-sdk/share) name a person as a member or as somebody who asked
        // for access. Their subject column is jsonb (a subject object), which the table map cannot express, so
        // they are erased here instead.
        const forms = subjects.map((s) => JSON.stringify({ type: 'user', id: s }));
        const members = await t.exec(`DELETE FROM share_members WHERE subject = ANY($1::jsonb[])`, [forms]);
        const requests = await t.exec(`DELETE FROM share_access_requests WHERE subject = ANY($1::jsonb[])`, [forms]);
        const owned = await t.exec("DELETE FROM shares WHERE service = 'exchange' AND owner_subject = ANY($1::jsonb[])", [forms]);
        if (Number(members) || Number(requests) || Number(owned)) {
            add(erased, 'share_rows', Number(members) + Number(requests) + Number(owned));
        }

        // The table map anonymised every v1 listing whose owner is one of the subjects; close the public ones and
        // delete the drafts outright. Nothing is published anywhere any more (the Search relay left with v1).
        const rows = await t.many('SELECT id, status, revision FROM exchange_listings WHERE owner IS NULL');
        let closed = 0;
        let deleted = 0;
        for (const row of rows) {
            if (row.status === 'draft') {
                await t.exec('DELETE FROM exchange_listings WHERE id = $1', [row.id]);
                deleted++;
                continue;
            }
            const revision = Math.max(1, Number(row.revision) || 1) + (row.status === 'closed' ? 0 : 1);
            await t.exec(
                `UPDATE exchange_listings
                 SET title = 'A deleted listing', summary = 'Removed with its maker''s account.', description = NULL,
                     wants = CASE WHEN mode = 'swap' THEN 'A deleted swap' ELSE NULL END,
                     status = 'closed', closed_reason = COALESCE(closed_reason, 'withdrawn'), closed_at = COALESCE(closed_at, now()),
                     revision = $2, updated_at = now()
                 WHERE id = $1`,
                [row.id, revision],
            );
            if (row.status === 'closed') continue;
            await t.exec("UPDATE exchange_offers SET status = 'declined', decided_at = now() WHERE listing_id = $1 AND status = 'open'", [row.id]);
            await t.exec("INSERT INTO exchange_listing_events (listing_id, from_status, to_status, reason, changed_by) VALUES ($1, $2, 'closed', 'account deletion', 'account-deletion')", [row.id, row.status]);
            closed++;
        }
        if (closed) add(retained, 'exchange_listings_closed', closed);
        if (deleted) add(erased, 'exchange_listings_drafts', deleted);
    }

    return createAccountData({
        db,
        service: 'exchange',
        tables: TABLES,
        extraErase,
        note: 'Erased: chats and messages, the characters with their companion and group chats, messages and read-aloud sound, the memory-note index, lorebooks, Locker rows and the 18+ confirmation. Other people’s remixes of the person’s characters credit a deleted account; a character they gave away moves to an address without their name. v1 listings are anonymised and closed (drafts deleted). A memory note’s text is in the person’s own OpenVibe memory, exported and erased there.',
        log,
    });
}

// The sharing system's own tables carry a person (a member, an access request). Their subject column is jsonb,
// so the table map cannot express them: they are erased in extraErase, with the rest of the person's rows.
const EXEMPT = {
    share_members: 'the sharing system own member rows: the subject is a jsonb subject, so they are erased in extraErase',
    share_access_requests: 'the sharing system own access requests: the subject is a jsonb subject, so they are erased in extraErase',
};

module.exports = { create, TABLES, TOPICS, EXEMPT };
