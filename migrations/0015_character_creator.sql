-- phase: expand
-- The creator an imported Character Card V2/V3 names (its data.creator), so the card leaves again with the name of
-- the person who made it, not the person who brought it in. NULL for a card made here: its creator is its handle.
-- Expand-only: one nullable column, nothing existing changes.

ALTER TABLE exchange_characters ADD COLUMN IF NOT EXISTS creator text;
