-- Track 2, caching: the AI's raw answer for one description, so the same text is never sent
-- to the AI twice (also when the AI found nothing). Key = fingerprint of prompt + description,
-- and the model name (a new model or a new prompt = a new key = asked again).
CREATE TABLE IF NOT EXISTS extraction_cache (
  content_hash TEXT NOT NULL,
  model        TEXT NOT NULL,
  raw_answer   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (content_hash, model)
);
