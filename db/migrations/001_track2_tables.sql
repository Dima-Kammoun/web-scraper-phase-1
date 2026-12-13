-- Track 2 — Structured extraction: 5 tables of clean facts about books.
-- Run with: npm run migrate   (each migration file runs only once)
--
-- Provenance (where a fact comes from) is kept on every "link" row:
--   document_id + version  -> the exact page and page version the fact was read from
--   source_url             -> the web address of that page
--   supporting_text        -> the words on the page that prove the fact
--   method                 -> 'selector' (read from a fixed spot on the page) or 'llm' (read by the AI)
-- A book or author with no link rows left (all its pages changed or disappeared) is deleted.

-- 1. author: one real person, only once (even if written "Austen, Jane" on another site).
CREATE TABLE IF NOT EXISTS author (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,                 -- display name: "Jane Austen"
  name_key    TEXT NOT NULL UNIQUE,          -- for matching: "austen jane"
  birth_year  SMALLINT,                      -- 1775
  death_year  SMALLINT,                      -- 1817
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (death_year IS NULL OR birth_year IS NULL OR death_year >= birth_year)
);

-- 2. book: one real book, only once (even if it is on 2 sites).
CREATE TABLE IF NOT EXISTS book (
  id          SERIAL PRIMARY KEY,
  title       TEXT NOT NULL,                 -- "Pride and Prejudice"
  title_key   TEXT NOT NULL,                 -- for matching: "pride and prejudice"
  author_key  TEXT NOT NULL DEFAULT '',      -- surname of the first author: "austen"
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (title_key, author_key)             -- same title + same author = same book
);
CREATE INDEX IF NOT EXISTS book_title_idx ON book (title);

-- 3. book_author: "this person wrote this book" (+ provenance).
CREATE TABLE IF NOT EXISTS book_author (
  id              SERIAL PRIMARY KEY,
  book_id         INT NOT NULL REFERENCES book(id) ON DELETE CASCADE,
  author_id       INT NOT NULL REFERENCES author(id) ON DELETE CASCADE,
  document_id     INT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version         INT NOT NULL,
  source_url      TEXT NOT NULL,
  supporting_text TEXT NOT NULL,             -- "Austen, Jane, 1775-1817"
  method          TEXT NOT NULL DEFAULT 'selector' CHECK (method IN ('selector', 'llm')),
  extracted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (book_id, author_id, document_id)
);
CREATE INDEX IF NOT EXISTS book_author_author_idx ON book_author (author_id);
CREATE INDEX IF NOT EXISTS book_author_doc_idx ON book_author (document_id);

-- 4. book_subject: "this book is about this" (+ provenance).
--    kind: 'subject' (Standard Ebooks / Online Books subjects), 'category' (Books to Scrape),
--          'place' and 'period' (where and when the story happens, read by the AI from the description).
CREATE TABLE IF NOT EXISTS book_subject (
  id              SERIAL PRIMARY KEY,
  book_id         INT NOT NULL REFERENCES book(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN ('subject', 'category', 'place', 'period')),
  name            TEXT NOT NULL,             -- "Courtship -- Fiction"
  name_key        TEXT NOT NULL,             -- "courtship fiction"
  document_id     INT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version         INT NOT NULL,
  source_url      TEXT NOT NULL,
  supporting_text TEXT NOT NULL,
  method          TEXT NOT NULL DEFAULT 'selector' CHECK (method IN ('selector', 'llm')),
  extracted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (book_id, kind, name_key, document_id)
);
CREATE INDEX IF NOT EXISTS book_subject_name_idx ON book_subject (kind, name_key);
CREATE INDEX IF NOT EXISTS book_subject_doc_idx ON book_subject (document_id);

-- 5. book_source: "this book appears on this web page", with that page's own typed facts.
CREATE TABLE IF NOT EXISTS book_source (
  id              SERIAL PRIMARY KEY,
  book_id         INT NOT NULL REFERENCES book(id) ON DELETE CASCADE,
  document_id     INT NOT NULL UNIQUE REFERENCES documents(id) ON DELETE CASCADE, -- one page = one book
  version         INT NOT NULL,
  site            TEXT NOT NULL,
  source_url      TEXT NOT NULL,
  title_on_page   TEXT NOT NULL,             -- the title exactly as the page writes it
  word_count      INT CHECK (word_count >= 0),            -- Standard Ebooks
  reading_ease    NUMERIC(5, 2),                          -- Standard Ebooks
  call_number     TEXT,                                   -- Online Books Page
  price           NUMERIC(8, 2) CHECK (price >= 0),       -- Books to Scrape
  currency        CHAR(3),                                -- 'GBP'
  in_stock        INT CHECK (in_stock >= 0),              -- Books to Scrape
  rating          SMALLINT CHECK (rating BETWEEN 1 AND 5),-- Books to Scrape
  upc             TEXT,                                   -- Books to Scrape
  supporting_text TEXT NOT NULL,
  method          TEXT NOT NULL DEFAULT 'selector' CHECK (method IN ('selector', 'llm')),
  extracted_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS book_source_book_idx ON book_source (book_id);
CREATE INDEX IF NOT EXISTS book_source_site_idx ON book_source (site);
