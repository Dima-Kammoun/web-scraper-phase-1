-- Track 2, deduplication: when two author records turn out to be the same person (rule 2 in
-- src/extract.js, e.g. "M. Artsybashev" and "Mikhail Artsybashev"), they are merged into one row.
-- The other spellings are kept here, so the next page that writes the name that way finds the
-- same person by rule 1 (name key or alias key).
ALTER TABLE author ADD COLUMN IF NOT EXISTS aliases    TEXT[] NOT NULL DEFAULT '{}'; -- {"M. Artsybashev"}
ALTER TABLE author ADD COLUMN IF NOT EXISTS alias_keys TEXT[] NOT NULL DEFAULT '{}'; -- {"artsybashev m"}
CREATE INDEX IF NOT EXISTS author_alias_keys_idx ON author USING GIN (alias_keys);
