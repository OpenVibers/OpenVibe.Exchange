-- phase: migrate
-- Plan 156, the previous release beside this one: that release decides by the old `speak` column alone (it reads a
-- chat aloud unless speak is false), and `speak` defaulted to true, so every chat this release made, and every chat
-- made before, was still read aloud there without the person's yes (during the switch-over and on a rollback in the
-- N-1 window). `speak` now says yes only where voice_consent_at holds a yes, and a new row starts written in either
-- release. Both releases then agree; a choice made here keeps writing both columns. Safe to run again.

ALTER TABLE exchange_companion_chats ALTER COLUMN speak SET DEFAULT false;
ALTER TABLE exchange_group_chats ALTER COLUMN speak SET DEFAULT false;
UPDATE exchange_companion_chats SET speak = false WHERE speak AND voice_consent_at IS NULL;
UPDATE exchange_group_chats SET speak = false WHERE speak AND voice_consent_at IS NULL;
