-- phase: expand
-- Plan 156: a remix credits the person who made the character first, by their handle (and the name an imported card
-- carries), on its page and inside its exported card. A handle alone cannot be found again once that person's account
-- is erased (their own cards go with it), so a remix also keeps the first creator's subject, and the account deletion
-- (server/identity/account-data.js) blanks the credit by it: an erased account's name is not left on other people's
-- pages. Safe to run again.

ALTER TABLE exchange_characters ADD COLUMN IF NOT EXISTS original_owner text COLLATE "C";   -- the first creator's usr_…, or null

-- A card given to somebody else keeps its maker's handle, so it keeps their account too (server/sharing.js does this
-- from now on): the account that gave it away the first time.
UPDATE exchange_characters c
   SET original_owner = (SELECT t.from_subject->>'id' FROM share_transfers t
                          WHERE t.service = 'exchange' AND t.kind = 'character' AND t.resource_id = c.id
                            AND t.state = 'accepted' AND t.from_subject->>'type' = 'user'
                          ORDER BY t.requested_at, t.id LIMIT 1)
 WHERE c.remix_of IS NULL AND c.original_author IS NULL AND c.original_owner IS NULL;

-- Remixes made before this: the credited handle's account, from the oldest card that handle still has (the account that
-- made that card, which is not its owner any more when it was given away). Only a card made before the remix counts: a
-- card made after it under the same handle is a later person's, who took the handle once its account was erased.
UPDATE exchange_characters c
   SET original_owner = (SELECT COALESCE((SELECT t.from_subject->>'id' FROM share_transfers t
                                           WHERE t.service = 'exchange' AND t.kind = 'character' AND t.resource_id = p.id
                                             AND t.state = 'accepted' AND t.from_subject->>'type' = 'user'
                                           ORDER BY t.requested_at, t.id LIMIT 1), p.owner)
                          FROM exchange_characters p
                          WHERE lower(p.handle) = lower(c.original_author) AND p.created_at <= c.created_at
                          ORDER BY p.created_at, p.id LIMIT 1)
 WHERE c.original_author IS NOT NULL AND c.original_owner IS NULL;

-- A credited handle with no card left from before the remix: cards are only ever removed with their account, so that
-- account was erased before this ran. Its name goes now, as it would have then.
UPDATE exchange_characters c
   SET original_author = 'a deleted account', creator = 'a deleted account'
 WHERE c.original_author IS NOT NULL AND c.original_owner IS NULL AND c.original_author <> 'a deleted account'
   AND NOT EXISTS (SELECT 1 FROM exchange_characters p WHERE lower(p.handle) = lower(c.original_author) AND p.created_at <= c.created_at);

-- A credit found above whose account was erased before this ran (its card had been given away, so the handle still
-- has a card): the deletion is on record, and the name goes now too.
UPDATE exchange_characters
   SET original_author = 'a deleted account', creator = 'a deleted account', original_owner = NULL
 WHERE original_owner IN (SELECT subject FROM account_data_events WHERE kind = 'deletion');

-- A card given away by a person whose account was erased (blanked just above) still has their handle as its address
-- and its "by": it moves to one that names nobody, 'a-deleted-account-' and its own id, as the erase does from now on
-- (server/identity/account-data.js). A remix's handle is its remixer's and stays.
UPDATE exchange_characters
   SET handle = 'a-deleted-account-' || lower(substr(id, 5))
 WHERE remix_of IS NULL AND original_author = 'a deleted account' AND handle <> 'a-deleted-account-' || lower(substr(id, 5));

CREATE INDEX IF NOT EXISTS exchange_characters_original_owner ON exchange_characters (original_owner) WHERE original_owner IS NOT NULL;

-- A card's tags go with the card. The tag row's key is the card id, so ON DELETE SET NULL (0006) could never be
-- carried out: deleting a tagged card, and with it erasing an account that has one, failed on the key.
ALTER TABLE exchange_character_tags DROP CONSTRAINT IF EXISTS exchange_character_tags_character_id_fkey;
ALTER TABLE exchange_character_tags ADD CONSTRAINT exchange_character_tags_character_id_fkey
    FOREIGN KEY (character_id) REFERENCES exchange_characters (id) ON DELETE CASCADE;
