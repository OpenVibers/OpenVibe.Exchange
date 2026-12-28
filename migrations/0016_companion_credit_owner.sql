-- phase: expand
-- Plan 156: a remix credits the person who made the character first, by their handle (and the name an imported card
-- carries), on its page and inside its exported card. A handle alone cannot be found again once that person's account
-- is erased (their own cards go with it), so a remix also keeps the first creator's subject, and the account deletion
-- (server/identity/account-data.js) blanks the credit by it: an erased account's name is not left on other people's
-- pages. Safe to run again.

ALTER TABLE exchange_characters ADD COLUMN IF NOT EXISTS original_owner text COLLATE "C";   -- the first creator's usr_…, or null

-- Remixes made before this: the credited handle's subject, from the oldest card that handle still has.
UPDATE exchange_characters c
   SET original_owner = (SELECT p.owner FROM exchange_characters p
                          WHERE lower(p.handle) = lower(c.original_author)
                          ORDER BY p.created_at, p.id LIMIT 1)
 WHERE c.original_author IS NOT NULL AND c.original_owner IS NULL;

-- A credited handle with no card left at all: cards are only ever removed with their account, so that account was
-- erased before this ran. Its name goes now, as it would have then.
UPDATE exchange_characters c
   SET original_author = 'a deleted account', creator = 'a deleted account'
 WHERE c.original_author IS NOT NULL AND c.original_owner IS NULL AND c.original_author <> 'a deleted account'
   AND NOT EXISTS (SELECT 1 FROM exchange_characters p WHERE lower(p.handle) = lower(c.original_author));

CREATE INDEX IF NOT EXISTS exchange_characters_original_owner ON exchange_characters (original_owner) WHERE original_owner IS NOT NULL;

-- A card's tags go with the card. The tag row's key is the card id, so ON DELETE SET NULL (0006) could never be
-- carried out: deleting a tagged card, and with it erasing an account that has one, failed on the key.
ALTER TABLE exchange_character_tags DROP CONSTRAINT IF EXISTS exchange_character_tags_character_id_fkey;
ALTER TABLE exchange_character_tags ADD CONSTRAINT exchange_character_tags_character_id_fkey
    FOREIGN KEY (character_id) REFERENCES exchange_characters (id) ON DELETE CASCADE;
