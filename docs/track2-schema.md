# Track 2 — Structured extraction: the schema

Files: [001_track2_tables.sql](../db/migrations/001_track2_tables.sql), [002_author_aliases.sql](../db/migrations/002_author_aliases.sql), [003_extraction_cache.sql](../db/migrations/003_extraction_cache.sql) · run with `npm run migrate`.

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
| `aliases`, `alias_keys` | TEXT[] — other spellings merged into this person (rule 2) | {M. Artsybashev}, {artsybashev m} |

### `book` — one real book
| Column | Type | Example |
|---|---|---|
| `id` | SERIAL, primary key | 40 |
| `title` | TEXT | Pride and Prejudice |
| `title_key`, `author_key` | TEXT, **unique together** (same main title + last word of the first author's surname = same book) | pride and prejudice, austen |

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

## Deduplication (identity rules)

- **Book**: same main title (lower case, accents and punctuation removed, subtitle after `:` or `, or` cut,
  "The/A/An" dropped) **and** same last word of the first author's surname ("Van Dine, S. S." and "S. S. Van Dine" → `dine`).
- **Author, rule 1**: same `name_key` (surname + given names, either order), or a key in `alias_keys`.
- **Author, rule 2 (looser)**: only for two names on the **same book**: same surname, and the other name words fit
  (equal or an initial: "M." = "Mikhail"; "Mrs.", "Baroness" etc. ignored). The two rows are merged; the other
  spelling goes to `aliases` / `alias_keys`, so later pages find the person by rule 1. Each page still keeps
  the name exactly as written in `book_author.supporting_text`.

20 merges are hand-checked in [eval/merge-check.md](../eval/merge-check.md) (`npm run merge-check`).

## Caching

`extraction_cache` (content hash of prompt + description, model) stores the AI's raw answer, so an unchanged
description is never sent to the AI twice, even when the AI found nothing. (Embeddings use `embedding_cache`.)

## Migrations

`scripts/migrate.js` runs every file in `db/migrations/` in name order, inside a transaction (all or nothing), and
records it in `schema_migrations`, so each file runs only once.
