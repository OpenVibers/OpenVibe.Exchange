-- phase: expand
-- Plan 156: reading the answers aloud is a choice the person makes in each chat, never a default. The old `speak`
-- column was true for every chat unless the person said no, so it is not read any more: a chat reads its answers
-- aloud only when voice_consent_at holds the moment the person turned the voice on. Every chat made before this is
-- written only until its person turns the voice on. Expand-only and safe to run again; `speak` stays as it is.

ALTER TABLE exchange_companion_chats ADD COLUMN IF NOT EXISTS voice_consent_at timestamptz;   -- null: written only
ALTER TABLE exchange_group_chats ADD COLUMN IF NOT EXISTS voice_consent_at timestamptz;       -- null: written only
