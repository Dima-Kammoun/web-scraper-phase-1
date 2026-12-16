# Book Scraper — Web Scraper Phase 1 + Phase 2

A crawler that **extracts, cleans, versions and serves** book data from three static websites,
with an authenticated API (Swagger docs) and a small web UI called *The Reading Room*.

| Site | What we take | Notes |
|---|---|---|
| [Standard Ebooks](https://standardebooks.org/ebooks) | book pages (author, subjects, word count, reading ease…) | listing pages `/ebooks?page=N` |
| [The Online Books Page](https://onlinebooks.library.upenn.edu/) | book records (author, subjects, links to free copies) | **the 150+ page pagination site**: the title browse list (“next>” pages) |
| [Books to Scrape](https://books.toscrape.com/) | book pages (price, stock, rating, UPC, product table) | the one allowed scraping sandbox |

Theme: **book catalogs**. The three sites share titles and authors, so Phase 2 can combine them.

**Phase 2 track: Track 2 — Structured extraction** (see [below](#track-2--structured-extraction)).

**Phase 2 deliverables**

| What | Where |
|---|---|
| Report (Phase 1 + Phase 2 sections 8–14) | [docs/report.pdf](docs/report.pdf) |
| Track 2 schema | [db/track2-schema.md](db/track2-schema.md), migrations in [db/migrations/](db/migrations/) |
| Evaluation: 30 questions, results | [eval/questions.json](eval/questions.json), [eval/RESULTS.md](eval/RESULTS.md), `eval/results-*.json` |
| Merge check (20 merges) | [eval/merge-check.md](eval/merge-check.md) |
| Prompt templates | [prompts/answer.txt](prompts/answer.txt), [prompts/extract.txt](prompts/extract.txt) |
| Database dump | [db/dump/scraper.dump](db/dump/scraper.dump) (see *Database dump* below) |
| Video | [Watch the demo video (Google Drive)](https://drive.google.com/file/d/1QRKzk3l33hZOk3An9fmM99FLvBCe9Bcz/view?usp=sharing) |

---

## Quick start

You need **Node.js 20+** and **PostgreSQL 14+** running locally.
For the Phase 2 **Ask** page you also need **Ollama** (the AI models). **Qdrant is optional.**
To try Phase 2 with all data already loaded, follow [Running Phase 2 (guide for the evaluator)](#running-phase-2-guide-for-the-evaluator).

```bash
npm install
cp .env.example .env          # then edit .env: database password, JWT secret, two account passwords
npm run db:create             # creates the "scraper" database (once)
npm run db:setup              # creates the tables and the admin + viewer accounts
npm start                     # API + web UI on http://localhost:3000
```

- Web UI: <http://localhost:3000> — log in with the admin or viewer account from `.env`
- API docs (Swagger): <http://localhost:3000/docs>
- Health check (no login): <http://localhost:3000/health>

Start a crawl from the dashboard (admin), or from the command line:

```bash
npm run crawl                                  # full crawl of the 3 sites (resumes an unfinished one)
npm run crawl -- --new --max-pages 320         # new crawl, up to 320 pages per site
npm run crawl -- --sites books --max-pages 20  # one site only
npm run crawl -- --mode incremental            # re-crawl known pages; only changed ones get a new version
```

Press **Ctrl+C** once to stop safely; running `npm run crawl` again resumes from where it stopped.

## All commands

| Command | What it does |
|---|---|
| `npm start` | API + web UI (port from `PORT`, default 3000) |
| `npm test` | unit tests (saved HTML / robots.txt files, no live sites) |
| `npm run db:create` | create the database named in `DATABASE_URL` |
| `npm run db:setup` | create tables + first accounts (safe to run again) |
| `npm run migrate` | run the Phase 2 migrations in `db/migrations/` (each runs once) |
| `npm run db:reset` | delete all crawled data, **keep the user accounts** |
| `npm run db:dump` | write `db/dump/scraper.dump` (compressed, without user accounts and queue history) |
| `npm run crawl -- [options]` | command-line crawler (`--new`, `--sites a,b`, `--max-pages N`, `--max-depth N`, `--mode full\|incremental`) |
| `npm run export [-- --limit N]` | write cleaned documents to `exports/<site>.json` |
| `npm run demo-server` | local test site on port 4000 (failures + versioning demo) |
| `npm run user -- list` / `add <name> <password> <admin\|viewer>` | manage accounts |

## Track 2 — Structured extraction

Phase 2 turns the crawled pages into **clean records**: books, authors, and subjects, each stored once even when it
appears on several sites, with the source page, page version and supporting text kept for every fact.

```bash
npm run migrate        # creates the 5 Track 2 tables (book, author, book_author, book_subject, book_source)
npm run worker         # (own window) does the extraction jobs
npm run extract-all    # queues one "extract-document" job per page of the 3 book sites
npm run entities       # counts + one book with all its facts and proof (default: "Pride and Prejudice")
npm run demo:update-facts   # shows that facts from an old page version are removed
npm run merge-check    # picks 20 merges (loosest first) -> eval/merge-check.md with the hand verdicts
```

How the tables are filled:
1. **Selector fields first** (no AI): author, birth/death years, subjects, category, word count, call number, price,
   rating… come from the fields already extracted by `src/siteRules.js` ([src/extract.js](src/extract.js)).
2. **The LLM only for facts inside description text**: where and when the story happens, from Standard Ebooks
   descriptions ([src/extractLlm.js](src/extractLlm.js), prompt [prompts/extract.txt](prompts/extract.txt)). Ollama JSON
   mode; the answer is validated with **Zod** and each value must appear in the description. Invalid answers are
   logged to `logs/llm-rejected.jsonl` and never saved.
3. **Deduplication**: "Austen, Jane, 1775-1817" and "Jane Austen" get the same key (`austen jane`), so one author row;
   the same main title + last word of the author surname gives one book row ([src/entityStore.js](src/entityStore.js)).
   A looser rule, only inside the same book, merges "M. Artsybashev" and "Mikhail Artsybashev" and keeps the other
   spelling as an alias. **Hand check: 20 of 20 merges correct** ([eval/merge-check.md](eval/merge-check.md)).
   AI answers are cached by content hash (`extraction_cache`), so an unchanged description is never sent twice.
4. **Provenance** on every fact row: source URL, document id + version, supporting text, method (`selector`/`llm`).
5. **Updates**: when the crawler stores a new page version, `chunk-document` also queues `extract-document`; that
   page's rows from older versions are deleted, then books/authors no page supports any more are deleted.

Table design: [db/track2-schema.md](db/track2-schema.md).

Web UI (Phase 2, [public/phase2.js](public/phase2.js)):
- **Ask** (`#/ask`): question box, optional site filter; the answer has numbered citations `[1]` that open the
  source page, and a source list with the quoted snippet. Questions the sources cannot answer are refused.
- **Records** (`#/records/books`, `authors`, `subjects`): the Track 2 entity browser: filters, click a column title
  to sort, pages; each record page (`#/record/books/45`) shows related records and every source link with its proof.

## Settings (`.env`)

All settings come from environment variables (see [.env.example](.env.example)). No secrets are in the repository.

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | — | PostgreSQL connection string |
| `USER_AGENT` | `BookScraperBot/1.0 (…contact…)` | how the crawler introduces itself (with a contact address) |
| `JWT_SECRET` | — | secret used to sign login tokens |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD`, `VIEWER_USERNAME` / `VIEWER_PASSWORD` | — | first two accounts, created by `db:setup` |
| `PORT` | 3000 | API port |
| `REQUEST_DELAY_MS` | 1000 | minimum wait between two requests to the same site (a site's `Crawl-delay` wins if longer) |
| `REQUEST_TIMEOUT_MS` | 15000 | give up on a request after this long |
| `MAX_ATTEMPTS` | 3 | tries per URL before it goes to `failed_urls` |
| `RETRY_BASE_DELAY_MS` | 1000 | first retry wait; doubles each time (1 s, 2 s, 4 s…) |
| `MAX_PAGES` / `MAX_DEPTH` | 150 / 3 | default crawl limits per site |

## How it works (short)

```
start URLs ─► pages table (the frontier + "seen" set, UNIQUE normalized url)
                 │  next queued URL of each site
                 ▼
           processUrl(url)
             1. robots.txt allowed?            no ─► status "blocked"
             2. wait for the per-site delay
             3. fetch (retry 429/503/timeout with backoff + Retry-After)
                                               still failing ─► failed_urls, crawl continues
             4. save raw HTML, status code, fetch time
             5. clean ─► blocks (headings, paragraphs, lists, tables) + site fields
             6. validate with Zod                invalid ─► pages.reject_reason
             7. content hash changed? ─► new version (old versions kept)
             8. save links, queue new ones
           all of 4–8 in ONE transaction, upserts on the normalized URL (idempotent)
```

The full report (architecture diagram, URL-life flowchart, data model, choices, compliance) is in the PDF report.

### Where each requirement lives

| Requirement | Code |
|---|---|
| fetching, User-Agent, timeout | [src/fetcher.js](src/fetcher.js) |
| URL normalization, link extraction | [src/url.js](src/url.js), [src/links.js](src/links.js) |
| site maps (what to follow), domain limit | [src/sites.js](src/sites.js) |
| robots.txt (+ Crawl-delay) | [src/robots.js](src/robots.js) |
| per-domain rate limit | [src/rateLimiter.js](src/rateLimiter.js) |
| retries, backoff, Retry-After | [src/retry.js](src/retry.js) |
| frontier, depth/page limits, resume, `processUrl` | [src/crawler.js](src/crawler.js) |
| cleaning, site-specific fields | [src/cleaner.js](src/cleaner.js), [src/siteRules.js](src/siteRules.js) |
| schema validation (Zod) | [src/validate.js](src/validate.js) |
| hashing, versioning, tables, removed pages | [src/storage.js](src/storage.js) |
| database schema (8 tables) | [db/schema.sql](db/schema.sql) |
| API, roles, Swagger | [src/api.js](src/api.js), [src/auth.js](src/auth.js), [src/openapi.js](src/openapi.js) |
| web UI | [public/](public/) |

## API

Every endpoint except `/health` needs a token: `POST /auth/login` with `{"username","password"}`,
then send `Authorization: Bearer <token>`. Try it all from <http://localhost:3000/docs>.

| Endpoint | Role | Purpose |
|---|---|---|
| `POST /crawls` | admin | start a crawl (`full` or `incremental`) |
| `GET /crawls`, `GET /crawls/:id` | viewer | crawl progress and errors |
| `GET /pages/:id/raw` | viewer | raw HTML and fetch details |
| `GET /documents`, `GET /documents/:id` | viewer | cleaned documents (filter by `site`, `title`, `removed`; paginated with `page`, `pageSize`) |
| `GET /documents/:id/versions` | viewer | version history with change summaries |
| `GET /search?q=&site=` | viewer | full-text search (PostgreSQL `tsvector` + GIN index) with highlighted snippets |
| `GET /sites` | viewer | the three sites and their document counts |
| `GET /search/hybrid?q=&site=&mode=` | viewer | Phase 2: keyword + vector search mixed with RRF, with scores |
| `POST /ask` | viewer | Phase 2: question in, answer with numbered citations (URL + snippet) out |
| `GET /entities/:type` | viewer | Track 2: `books`, `authors`, `subjects` with filters (e.g. `author`, `site`, `multiSite`, `minPrice`, `kind`), `sort` (`-` = high to low) and `page`/`pageSize` |
| `GET /entities/:type/:id` | viewer | Track 2: one record with its related records and every source link + supporting text |
| `GET /failed`, `POST /failed/:id/retry` | admin | failed URLs, and retry one |
| `GET /health` | public | database status, running crawl, queue length, active workers |

## Demonstrating failures and versioning

Start the local test site in a second terminal: `npm run demo-server` (port 4000).

| Scenario | How to see it |
|---|---|
| 429 / 503 / timeout | `npm run crawl -- --new --sites demo` — `/flaky` fails twice then works (Retry-After honored), `/slow` times out and is retried |
| a URL that always fails | `/always-fails` ends in `failed_urls` after 3 tries; the crawl carries on (see `GET /failed` or the dashboard) |
| Ctrl+C / crash | `npm run crawl -- --new --max-pages 30`, press Ctrl+C, then `npm run crawl`: it resumes, no page is fetched twice, no duplicate rows |
| versioning | edit a price in `demo-site/books/the-time-machine.html`, run `npm run crawl -- --mode incremental --sites demo`: only that book gets version 2 |

## Sample data export

`exports/` holds `standardebooks.json` (319 documents), `onlinebooks.json` (140) and `books.json` (316), plus `demo.json`
(the local demo site, with *The Time Machine* in 3 versions).
Each document has its blocks, site fields, content hash, crawl time, version, tables (rows and columns),
links and full version history. Documents with several versions come first in each file.

## Why Node.js

**Node.js (JavaScript)** was chosen over **Python**: a crawler mostly *waits* for the network, and Node's
built-in `fetch` and async/await make that simple without extra libraries. The API, the crawler and the
web UI are all in one language, and Cheerio gives a jQuery-like HTML parser. Python (requests +
BeautifulSoup + FastAPI) would work just as well, but would mean two languages once the browser UI is added.

## Compliance

- Every URL is checked against the site's `robots.txt` before fetching. If robots.txt cannot be read,
  nothing is fetched from that site (tried again after a minute).
- A descriptive User-Agent with a contact address is sent on every request.
- At most one request per second per site, or the site's `Crawl-delay` if longer (The Online Books Page asks for 5 s).
- No logins, paywalls or CAPTCHAs are crawled, and no bot-detection is bypassed.

## Running Phase 2 (guide for the evaluator)

The fastest way to try everything is to load the database dump: no crawling and no AI indexing needed.

### What you need

| Program | Needed for | Required? |
|---|---|---|
| Node.js 20+ and PostgreSQL 14+ | everything | **yes** |
| [Ollama](https://ollama.com/download) with 2 models | the Ask page, `/ask`, `/search/hybrid` (the AI writes answers and turns the question into a vector) | **yes, for Phase 2 answers** |
| Qdrant (vector database) | faster meaning search on very large data | **no, optional** (see the two modes below) |

Ollama is free and local (no account, no API key, cost $0). After installing it, download the two models once
(about 2.3 GB):

```bash
ollama pull nomic-embed-text   # makes the embeddings (768 numbers per piece)
ollama pull llama3.2:3b        # writes the answers and extracts place/period
```

Check: <http://localhost:11434> says "Ollama is running".

### Steps (5 commands)

```bash
npm install
cp .env.example .env                                     # then edit .env: database password, JWT secret, two account passwords
npm run db:create                                        # creates the empty "scraper" database
pg_restore --no-owner -d "<DATABASE_URL>" db/dump/scraper.dump   # loads all data (use the DATABASE_URL from .env)
npm run db:setup                                         # creates the admin and viewer accounts from .env
```

Then, in two windows:

```bash
npm run worker       # window 1: does all AI work (questions, answers, new pages)
npm start            # window 2: API + web UI on http://localhost:3000
```

That is all: open <http://localhost:3000>, log in, and use **Ask** and **Records**.

**Which password?** You choose your own: no password from the author is needed. Log in with the passwords you wrote
in `.env` before running `npm run db:setup`:

- `admin` (`ADMIN_PASSWORD`): everything, including starting crawls and retrying failed pages
- `viewer` (`VIEWER_PASSWORD`): reading, searching and asking questions

To change a password later: `npm run user -- add <name> <new password> <admin|viewer>` (editing `.env` alone does not
change an account that already exists).

### The two modes of meaning search (chosen automatically)

Every embedding is saved in PostgreSQL (`embedding_cache`, the content-hash cache). Qdrant is the vector database
we use for fast search; it holds a copy of the same vectors.

| | **Mode 1: without Qdrant** (default for the evaluator) | **Mode 2: with Qdrant** |
|---|---|---|
| When | Qdrant is not running (or is empty) | Qdrant is running at `QDRANT_URL` (default `http://localhost:6333`) |
| How meaning search works | the code compares the question with every active piece's vector from PostgreSQL (exact search) | Qdrant finds the closest vectors (fast index) |
| Extra setup | none | start Qdrant, then run `npm run embed-all` once to copy the vectors in (no AI work: they come from the cache) |
| Results | **identical**: tested on all 30 evaluation questions in both chunking modes (60 searches), same top 10 in the same order; the evaluation scores are the same | |

Nothing has to be switched: on every search the code tries Qdrant and, if it does not answer, uses PostgreSQL.
The server prints once: `Qdrant is not running (or empty): meaning search uses the fingerprints saved in PostgreSQL.`
<http://localhost:3000/health> shows which services answer, for example
`{"status":"ok","database":"ok","qdrant":"not running","ollama":"ok", ...}`.

Mode 1 compares the question with every piece (about 4,900 here, under a second). Qdrant's index is the better
choice when there are millions of pieces; that is why it is the project's vector store (see report, section 10).

**To use Mode 2 (optional):** download `qdrant-x86_64-pc-windows-msvc.zip` from
<https://github.com/qdrant/qdrant/releases> (tested with v1.20.3), unzip it and run `qdrant.exe`
(or with Docker: `docker run -p 6333:6333 qdrant/qdrant`). Then run `npm run embed-all` once; it fills Qdrant from
the cache and also catches up on pages that changed while Qdrant was not running.

### What works without Ollama

Login, crawling, the catalog, keyword search, the Records browser (`/entities`), the merge check and `npm test`.

## Database dump

`db/dump/scraper.dump` is a compressed PostgreSQL dump (`npm run db:dump`) of every table: crawled pages, documents and
versions, chunks, the embedding and LLM caches, and the 5 Track 2 tables. Left out on purpose: the **data** of `users`
(password hashes) and the `pgboss` queue history (the worker creates its queue tables when it starts).
How to load it: see [Steps](#steps-5-commands) above.

## Tests

`npm test` — URL normalization, robots.txt rules, rate limiter, retries/backoff, HTML cleaning,
change detection (versioning), link extraction and login roles. They use saved files in
[test/fixtures](test/fixtures), never live sites.
