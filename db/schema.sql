-- Database tables for the web scraper.
-- "IF NOT EXISTS" means running this file twice is safe: nothing is created twice.

-- 1. crawls: one row each time we start a crawl.
CREATE TABLE IF NOT EXISTS crawls (
  id              SERIAL PRIMARY KEY,
  mode            TEXT NOT NULL CHECK (mode IN ('full', 'incremental')),
  sites           TEXT[] NOT NULL,
  status          TEXT NOT NULL DEFAULT 'running'
                  CHECK (status IN ('running', 'finished', 'stopped', 'failed')),
  max_pages       INT NOT NULL,
  max_depth       INT NOT NULL,
  pages_fetched   INT NOT NULL DEFAULT 0,
  pages_changed   INT NOT NULL DEFAULT 0,
  pages_unchanged INT NOT NULL DEFAULT 0,
  errors          INT NOT NULL DEFAULT 0,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at     TIMESTAMPTZ
);

-- 2. pages: every URL we know about.
--    It is our "seen" list AND our to-do list (frontier) AND the raw HTML store.
CREATE TABLE IF NOT EXISTS pages (
  id            SERIAL PRIMARY KEY,
  url           TEXT NOT NULL UNIQUE,          -- normalized URL, never stored twice
  site          TEXT NOT NULL,
  depth         INT NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued', 'done', 'failed', 'blocked')),
  crawl_id      INT REFERENCES crawls(id),     -- the crawl that last queued it
  http_status   INT,
  raw_html      TEXT,
  fetched_at    TIMESTAMPTZ,
  content_hash  TEXT,
  removed       BOOLEAN NOT NULL DEFAULT false, -- page disappeared (404/410)
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pages_status_idx ON pages (status, site);

-- 3. documents: the cleaned, latest version of each page.
CREATE TABLE IF NOT EXISTS documents (
  id            SERIAL PRIMARY KEY,
  page_id       INT NOT NULL UNIQUE REFERENCES pages(id),
  url           TEXT NOT NULL,
  site          TEXT NOT NULL,
  title         TEXT NOT NULL,
  blocks        JSONB NOT NULL,                -- headings, paragraphs, lists, tables in order
  fields        JSONB NOT NULL DEFAULT '{}',   -- site-specific: price, author, ...
  body_text     TEXT NOT NULL DEFAULT '',      -- plain text, used only for search
  content_hash  TEXT NOT NULL,
  version       INT NOT NULL DEFAULT 1,
  crawled_at    TIMESTAMPTZ NOT NULL,
  removed       BOOLEAN NOT NULL DEFAULT false,
  search_vector TSVECTOR GENERATED ALWAYS AS (
                  setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
                  setweight(to_tsvector('english', coalesce(body_text, '')), 'B')
                ) STORED
);
CREATE INDEX IF NOT EXISTS documents_search_idx ON documents USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS documents_site_idx ON documents (site);

-- 4. document_versions: every version ever seen (old ones are kept forever).
CREATE TABLE IF NOT EXISTS document_versions (
  id           SERIAL PRIMARY KEY,
  document_id  INT NOT NULL REFERENCES documents(id),
  version      INT NOT NULL,
  title        TEXT NOT NULL,
  blocks       JSONB NOT NULL,
  fields       JSONB NOT NULL DEFAULT '{}',
  content_hash TEXT NOT NULL,
  crawled_at   TIMESTAMPTZ NOT NULL,
  UNIQUE (document_id, version)
);

-- 5. doc_tables: HTML tables stored as rows and columns.
CREATE TABLE IF NOT EXISTS doc_tables (
  id          SERIAL PRIMARY KEY,
  document_id INT NOT NULL REFERENCES documents(id),
  version     INT NOT NULL,
  table_index INT NOT NULL,       -- 0 = first table on the page, 1 = second, ...
  headers     JSONB NOT NULL,     -- ["Section", "Reader", "Time"]
  rows        JSONB NOT NULL,     -- [["1", "Alice", "10:00"], ["2", "Bob", "12:30"]]
  UNIQUE (document_id, version, table_index)
);

-- 6. links: every link found on a page.
CREATE TABLE IF NOT EXISTS links (
  id             SERIAL PRIMARY KEY,
  source_page_id INT NOT NULL REFERENCES pages(id),
  target_url     TEXT NOT NULL,
  link_text      TEXT NOT NULL DEFAULT '',
  UNIQUE (source_page_id, target_url, link_text)
);

-- 7. failed_urls: URLs that kept failing after all retries.
CREATE TABLE IF NOT EXISTS failed_urls (
  id         SERIAL PRIMARY KEY,
  url        TEXT NOT NULL UNIQUE,
  site       TEXT NOT NULL,
  last_error TEXT NOT NULL,
  attempts   INT NOT NULL,
  crawl_id   INT REFERENCES crawls(id),
  failed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. Added on Day 2 (safe to run again: "IF NOT EXISTS").
--    Why a page's cleaned document was rejected by the quality check (NULL = it passed).
ALTER TABLE pages  ADD COLUMN IF NOT EXISTS reject_reason TEXT;
--    How many pages in a crawl failed the quality check.
ALTER TABLE crawls ADD COLUMN IF NOT EXISTS pages_rejected INT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS document_versions_doc_idx ON document_versions (document_id);
--    To find quickly "which pages link to this address" (for a book's "linked from" list).
CREATE INDEX IF NOT EXISTS links_target_idx ON links (target_url);

-- 9. users: who can log in to the API and web UI.
--    The password is never stored as-is, only a scrambled version (a "hash" with a random "salt").
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'viewer')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ================= Phase 2 =================

-- 10. chunks: small pieces of each book page, for the AI (made by src/chunker.js).
--     Old pieces are never deleted when a page changes: they are marked active = false,
--     so they stop being used in answers but we can still see what the old version said.
CREATE TABLE IF NOT EXISTS chunks (
  id           SERIAL PRIMARY KEY,
  document_id  INT NOT NULL REFERENCES documents(id),
  version      INT NOT NULL,                  -- which version of the page it was cut from
  site         TEXT NOT NULL,
  url          TEXT NOT NULL,                 -- source address, for citations
  mode         TEXT NOT NULL CHECK (mode IN ('section', 'merged')),  -- how it was cut
  chunk_index  INT NOT NULL,                  -- 0 = first piece of the page, 1 = second, ...
  heading_path TEXT NOT NULL,                 -- "The Italian > Description"
  text         TEXT NOT NULL,
  content_hash TEXT NOT NULL,                 -- fingerprint of the text: same text = same hash
  active       BOOLEAN NOT NULL DEFAULT true, -- false = from an old page version, not used any more
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Word search: the heading path ("Pride and Prejudice > Book details") counts more (weight A)
  -- than the rest of the text (weight B), so a piece ABOUT the book wins.
  search_vector TSVECTOR GENERATED ALWAYS AS (
                  setweight(to_tsvector('english', heading_path), 'A') ||
                  setweight(to_tsvector('english', text), 'B')
                ) STORED,
  UNIQUE (document_id, version, mode, chunk_index)
);
CREATE INDEX IF NOT EXISTS chunks_active_idx ON chunks (mode, active, site);
CREATE INDEX IF NOT EXISTS chunks_hash_idx ON chunks (content_hash);
CREATE INDEX IF NOT EXISTS chunks_search_idx ON chunks USING GIN (search_vector);

-- 11. embedding_cache: the "notebook" of meaning fingerprints already made.
--     Key = fingerprint of the TEXT (content_hash) + model name. If two pieces have exactly
--     the same text (or a page did not change), the AI is never asked twice.
--     The vector is a plain list of numbers here; searching is done by Qdrant.
CREATE TABLE IF NOT EXISTS embedding_cache (
  content_hash TEXT NOT NULL,
  model        TEXT NOT NULL,
  vector       REAL[] NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (content_hash, model)
);
--     When the piece's fingerprint was stored in Qdrant (NULL = not yet).
ALTER TABLE chunks ADD COLUMN IF NOT EXISTS embedded_at TIMESTAMPTZ;
