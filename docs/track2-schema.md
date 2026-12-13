# Track 2 — Structured extraction: the schema

File: [db/migrations/001_track2_tables.sql](../db/migrations/001_track2_tables.sql) · run with `npm run migrate`.

Five tables turn book **pages** into clean **records**: each book and each author exists **once**, even when it
appears on several sites, and every fact remembers the page it was read from.

```
author 1───* book_author *───1 book 1───* book_subject
                                  │
                                  1
                                  │
                                  * book_source *───1 documents (Phase 1 pages)
```

## Provenance (where each fact comes from)

Every link row (`book_author`, `book_subject`, `book_source`) has:

| Column | Meaning | Example |
|---|---|---|
| `document_id` → `documents` | the page the fact was read from | 95 |
| `version` | the page version | 1 |
| `source_url` | the page address | https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice |
| `supporting_text` | the words on the page that prove it | `Austen, Jane, 1775-1817` |
| `method` | `selector` (fixed spot on the page) or `llm` (read by the AI from the description) | `selector` |

When a page gets a new version, rows from the old version are removed and the facts are read again.
A `book` or `author` with no link rows left is deleted.

## Tables

### `author` — one real person
| Column | Type | Example |
|---|---|---|
| `id` | SERIAL, primary key | 12 |
| `name` | TEXT | Jane Austen |
| `name_key` | TEXT, **unique** (used to merge "Austen, Jane" and "Jane Austen") | austen jane |
| `birth_year`, `death_year` | SMALLINT (death ≥ birth) | 1775, 1817 |

### `book` — one real book
| Column | Type | Example |
|---|---|---|
| `id` | SERIAL, primary key | 40 |
| `title` | TEXT | Pride and Prejudice |
| `title_key`, `author_key` | TEXT, **unique together** (same title + same author surname = same book) | pride and prejudice, austen |

### `book_author` — who wrote which book
`book_id` → book, `author_id` → author, plus provenance. Unique per (book, author, page).

### `book_subject` — what the book is about
| Column | Type | Example |
|---|---|---|
| `book_id` | → book | 40 |
| `kind` | `subject` · `category` · `place` · `period` | subject |
| `name`, `name_key` | TEXT | Courtship -- Fiction |
| provenance columns | | |

`subject`/`category` come from page selectors; `place`/`period` (where and when the story happens) come from the
AI reading the description, returned as JSON and checked with Zod.

### `book_source` — the book on one web page, with that page's typed facts
| Column | Type | Site |
|---|---|---|
| `book_id` → book, `document_id` → documents (**unique**: one page = one book) | INT | all |
| `site`, `source_url`, `title_on_page`, `version` | TEXT / INT | all |
| `word_count` | INT ≥ 0 | Standard Ebooks |
| `reading_ease` | NUMERIC(5,2) | Standard Ebooks |
| `call_number` | TEXT | Online Books Page |
| `price` | NUMERIC(8,2) ≥ 0, `currency` CHAR(3) | Books to Scrape |
| `in_stock` | INT ≥ 0 | Books to Scrape |
| `rating` | SMALLINT 1–5 | Books to Scrape |
| `upc` | TEXT | Books to Scrape |

## Migrations

`scripts/migrate.js` runs every file in `db/migrations/` in name order, inside a transaction (all or nothing), and
records it in `schema_migrations`, so each file runs only once.
