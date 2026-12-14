# LEARNING.md — Phase 2, step by step

My study notes for Phase 2, in simple words. One numbered section per step.
I use them for my report, my video and questions from my teacher.

My choice: **Track 2 — Structured extraction** (no GraphRAG).

---

## 0. Before we started: three big ideas and some setup

### 0a. RAG ("look things up first, then answer")

🎯 **WHAT:** A system that answers questions about my books using ONLY the pages I crawled,
and shows the page each fact came from.

❓ **WHY:** An AI model (a program that writes text) can invent answers. If it must first
look in my pages and only use what it finds, it can't make things up, and it must say
"I don't know" when my pages don't have the answer.

📚 **EXAMPLE:** Question: *"Who wrote The Italian?"*
1. Search my pages → find the Standard Ebooks page of *The Italian*.
2. Give that piece of text to the AI.
3. Answer: *"Ann Radcliffe [1]"*, where [1] links to that page.

📁 **FILES:** not built yet.

✅ **HOW TO CHECK:** later, with the Ask page.

### 0b. Qdrant (a "vector database" = a database that finds texts with a similar meaning)

🎯 **WHAT:** A program that stores a "meaning fingerprint" (a long list of numbers, called
an *embedding*) for each piece of my pages, and quickly finds the pieces whose meaning
is closest to a question.

❓ **WHY:** My Phase 1 search only finds pages with the *same words*. Without Qdrant,
a question with different words than the page would find nothing.

📚 **EXAMPLE:** I search *"scary old castle story"*. No page has those exact words, so word
search finds nothing. Qdrant still finds *The Italian* ("a scheming monk"), because the
*meaning* is close.

📁 **FILES:** Qdrant was not on my computer, so we downloaded the official version (v1.20.3)
from Qdrant's GitHub page into `C:\qdrant\` (outside my project).

✅ **HOW TO CHECK:** open http://localhost:6333 in the browser → it shows
`"title":"qdrant - vector search engine"`. (localhost = my own computer, 6333 = its
"door number".) To start it after a restart: `cd C:\qdrant; .\qdrant.exe`

### 0c. Gaps: what Phase 1 is missing for Phase 2

The Phase 2 PDF says: *"Fix any Phase 1 gaps that block Phase 2."* What we found:

| Phase 2 needs… | Phase 1 has it? |
|---|---|
| Page text kept in pieces (title, paragraphs, lists, tables), not one big text | ✅ yes ("blocks") |
| A waiting line for jobs (job queue), with retries | ❌ no → step 2 |
| The same books on two sites (overlap) | ❌ no, only ~2 shared → step 3 |
| A program that cuts pages into small pieces (chunker) | ❌ no → built later |
| My saved pages still in the database | checked in step 1 ✅ |

---

## 1. Check that Phase 1 still works

🎯 **WHAT:** Count how many book pages are saved in my database (the place where my data is
stored) for each site, and check that the website and the tests still work.

❓ **WHY:** All of Phase 2 is built on these saved pages. If they were lost, every next step
would fail and I'd look for the problem in the wrong place. Like checking the fridge
has food before cooking.

📚 **EXAMPLE:** The result on 13 December 2026:

| site | book pages |
|---|---|
| Standard Ebooks (`standardebooks`) | 319 |
| The Online Books Page (`onlinebooks`) | 140 |
| Books to Scrape (`books`) | 316 |
| my local test site (`demo`) | 3 |

No page is marked "removed" (removed = it disappeared from the website).

📁 **FILES:**
- `scripts/count-docs.js` (new): prints the number of saved book pages per site.
- `package.json` (changed): adds the short command `npm run count`.

✅ **HOW TO CHECK:**
- `npm.cmd run count` → a table with the 4 sites and the numbers above.
- `npm.cmd test` → `pass 49`, `fail 0` (the 49 automatic checks of Phase 1 all pass).
- `npm.cmd start`, then open http://localhost:3000 → my Phase 1 website opens
  (stop it with Ctrl+C).

💬 **For my report/video:** "Before Phase 2, I checked that my Phase 1 data was complete:
319 Standard Ebooks, 140 Online Books Page and 316 Books to Scrape documents, and all
49 tests pass."

---

## 2. A job queue (a waiting line for tasks) and a worker

🎯 **WHAT:** A waiting line for tasks (a *job queue*; one task = one *job*) and a helper program
(a *worker*) that takes the tasks from the line one by one and does them.

❓ **WHY:** In Phase 2 the AI has about 2,000 small tasks to do (for example, make a meaning
fingerprint for each piece of a page). My teacher requires them to go through a queue. Without it:
- if the program crashes halfway, I don't know which tasks were done;
- a task that fails once is lost forever;
- the website would freeze while the AI works.

With the queue, each task is first **saved in my database**, then **tried again** if it fails, with a
longer wait each time (2 s, then 4 s, then 8 s… this is called *backoff*). After 3 failed tries it goes
to a **box of failed tasks** called `failed-jobs` (a *dead-letter queue*), so I can look at it later.
It's the same idea as my Phase 1 crawler: retries with backoff, and `failed_urls` for pages that kept failing.

I use **pg-boss** (a ready-made job queue for Node.js). It keeps the waiting line **inside my own
PostgreSQL database** (in its own area called `pgboss`), so there was nothing new to install and a
crash never loses a task.

📚 **EXAMPLE:** I put 2 practice tasks in the line:
1. *"Say hello to The Italian"* → the worker prints `Hello, The Italian!` ✅
2. *"The Broken Book"*, which fails on purpose → the worker tries it 3 times
   (`try 1 of 3`, `try 2 of 3`, `try 3 of 3`), then it lands in the `failed-jobs` box ❌📦

Later, "say hello" is replaced by real work: "cut this page into pieces", "make a fingerprint".

📁 **FILES:**
- `src/queue.js` (new): sets up the waiting line and its rules (3 tries, waits that double, `failed-jobs` box).
- `scripts/worker.js` (new): the worker program that takes tasks and does them (`npm run worker`).
- `scripts/try-queue.js` (new): adds the 2 practice tasks and shows the `failed-jobs` box (`npm run try-queue`).
- `src/config.js` (changed): reads the 2 new settings (number of tries, first wait).
- `.env.example` (changed): shows the 2 new settings `JOB_MAX_ATTEMPTS=3` and `JOB_RETRY_DELAY_SECONDS=2`.
- `package.json` (changed): installs pg-boss, adds `npm run worker` and `npm run try-queue`.

✅ **HOW TO CHECK:**
1. Window 1: `npm.cmd run worker` → `Worker started. Waiting for jobs in: hello`
2. Window 2: `npm.cmd run try-queue` → `Added job ...` twice.
3. Window 1 now shows `Hello, The Italian!`, then `The Broken Book` tried 3 times, then
   `no tries left -> moved to "failed-jobs"`.
4. Wait 15 seconds, run `npm.cmd run try-queue` again → `Jobs in the "failed-jobs" box right now: 1`.
5. Stop the worker with Ctrl+C. `npm.cmd test` → `pass 49`, `fail 0`.

💬 **For my report/video:** "All AI work runs as jobs in a pg-boss queue stored in PostgreSQL:
each job is tried up to 3 times with exponential backoff (2 s, 4 s, 8 s), and jobs that still fail
go to a dead-letter queue called failed-jobs."

---

## 3. Make the sites overlap (the same books on 2 sites)

🎯 **WHAT:** A small crawl program (crawl = visit web pages and save them). For each author I already have
from Standard Ebooks, it searches that author on The Online Books Page and saves the books that are on
**both** sites. A second program shows me the list of shared books.

❓ **WHY:** My teacher wants 6 questions that need **two different sites** to answer. Before this step,
Standard Ebooks and The Online Books Page shared only **2 books**, because my Phase 1 crawl took Online
Books pages in alphabetical order, not by author. Without shared books, those questions can't be answered.

📚 **EXAMPLE:** Think of two libraries.
- 📗 Library 1 (Standard Ebooks) has *The Beasts of Tarzan* by Edgar Rice Burroughs.
- 📘 Library 2 (The Online Books Page) has it too, but I had never taken its card.

The program asks Library 2: *"Show me Edgar Rice Burroughs' books"* (120 results). It keeps only the
ones that Library 1 also has (*At the Earth's Core*, *The Beasts of Tarzan*, *The Cave Girl*) and takes those cards.

**How it knows it's the same book:** it tidies the titles before comparing ("The Italian: or, The
Confessional…" → "italian") and checks the author's family name ("Austen, Jane, 1775-1817" and
"Jane Austen" → "austen"). This tidying is in `src/normalize.js`. I'll reuse it in Track 2 to merge duplicates.

**Being polite:** it checks robots.txt (the site's rules for robots) and waits **5 seconds** between pages
(the site's `Crawl-delay`), takes at most 3 books per author, and stops after **400 pages** (about 35 minutes).
It reuses my Phase 1 crawler (retries, `failed_urls`, versions), so the new pages are saved exactly like the old ones.

📁 **FILES:**
- `scripts/crawl-authors.js` (new): searches each Standard Ebooks author and saves the shared books (`npm run crawl-authors`).
- `scripts/show-overlap.js` (new): lists the books that are on 2 sites (`npm run overlap`).
- `src/normalize.js` (new): tidies titles and author names so the same book is recognised.
- `src/crawler.js` (changed): shares its "write down a failed page" function with the new program.
- `package.json` (changed): adds `npm run crawl-authors` and `npm run overlap`.

✅ **HOW TO CHECK:**
- Before: `npm.cmd run overlap` → `also on The Online Books Page: 2`.
- `npm.cmd run crawl-authors` → lines like `[Agatha Christie] 14 results, 3 on both sites`, `new: The Man in the Brown Suit`.
- After (35 min): `npm.cmd run overlap` → a long list, each book with its 2 links.
- `npm.cmd run count` → more Online Books pages than 140.

💬 **For my report/video:** "My three sites barely overlapped, so I crawled extra Online Books Page records
for the authors already on Standard Ebooks, keeping only titles found on both sites, with robots.txt
respected and a 5-second delay. This gave me shared books for multi-source questions."

---

## 4. Cut each book page into small pieces ("chunks")

🎯 **WHAT:** A program that cuts each saved book page into **small pieces** called **chunks**,
one piece per part of the page, and saves them in a new table called `chunks`
(a table = a spreadsheet inside my database).

❓ **WHY:** When someone asks a question, the AI must read **only the useful part** of a page, not the
whole page. With whole pages:
- the AI gets confused by unhelpful text ("Download for Kindle", "Donate");
- it can't say **exactly where** the answer came from;
- too many whole pages don't fit in what the AI can read at once.

My teacher says: cut using the page's own **headings**, and never cut a table in the middle of a row.

📚 **EXAMPLE, my page *The Italian*** ("section" mode, 12 pieces):

| Piece | Heading path | What's inside |
|---|---|---|
| 0 | The Italian > Book details | Author: Ann Radcliffe, Subjects: Fiction, Word count: 172670 … |
| 2 | The Italian > Description | "Vincentio di Vivaldi, the only son and heir of the rich…" |
| 4 | The Italian > Read free | "This ebook is thought to be free of copyright…" |
| 7 | The Italian > A brief history of this ebook | update dates |

- **Piece 0 "Book details"** is made from my Phase 1 *fields* (author, subjects, price, rating…),
  because they are not in the page text, but people will ask about them.
- The **heading path** (for example `The Italian > Description`) is written at the top of each piece, so
  a piece always says which book and which part it comes from.
- Each piece also remembers its **page (document id)**, **version**, **web address (URL)** and a
  **fingerprint of its text** (*hash*: same text = same fingerprint), so we never send the same
  text to the AI twice.

**Two ways to cut** (my teacher asks me to compare two settings):
- **"section"**: one piece per heading, max ~1,000 letters → *The Italian* = **12** small pieces.
- **"merged"**: neighbouring sections glued together, max ~1,500 letters → *The Italian* = **3** bigger pieces.
  Each glued part keeps its own heading ("Description:") so nothing gets mixed up.

Too-long parts are cut **between sentences** (never mid-sentence) and tables **between rows**.
When a page gets a new version, its old pieces are switched off (`active = false`), not deleted.

📁 **FILES:**
- `src/chunker.js` (new): cuts one page into pieces, in "section" or "merged" mode.
- `src/chunkStore.js` (new): saves the pieces of one page in the `chunks` table and switches off old ones.
- `scripts/chunk-all.js` (new): cuts **all** my saved pages (`npm run chunk-all`).
- `db/schema.sql` (changed): the new `chunks` table (with word search on each piece).
- `test/chunker.test.js` (new): 7 automatic checks, for example "a table is never cut inside a row".
- `package.json` (changed): adds `npm run chunk-all`.

✅ **HOW TO CHECK:**
1. `npm.cmd run db:setup` → `Tables ready: chunks, crawls, ...` (my data is kept).
2. `npm.cmd run chunk-all` → lines like `The Italian -> 12 pieces (section), 3 (merged)`, then a table
   with the number of pieces per mode.
3. `npm.cmd test` → `pass 56`, `fail 0`.

💬 **For my report/video:** "I use structure-aware chunking: pages are cut on their own headings,
tables only between rows and long paragraphs only between sentences. Each chunk stores its document,
version, URL and heading path. I compare two settings: one chunk per section (max 1,000 characters)
and merged neighbouring sections (max 1,500 characters)."

---

## 5. Meaning fingerprints (embeddings) stored in Qdrant

🎯 **WHAT:** The AI on my computer (**Ollama**, with the small model **nomic-embed-text**) turns each piece
into a **meaning fingerprint**: a list of **768 numbers** (an *embedding*). All fingerprints are stored in
**Qdrant** (my *vector database* = a database that finds the closest fingerprints).

❓ **WHY:** My Phase 1 search is a **word detective**: it only finds pages with the exact same words.
- Search "monk" → finds *The Italian* ✅ (the page says "monk")
- Search "priest" → finds nothing ❌ (the page never says "priest")

With fingerprints it's also a **meaning detective**: pieces that mean similar things get similar numbers,
so "priest" also finds *The Italian* ✅.

📚 **EXAMPLE (real test on my computer):**
- Piece: *"The Italian… Summary: The union of two young lovers is threatened by a scheming monk."*
- Question *"book about a wicked priest and lovers"* → closeness **0.683**
- Question *"price of a cookbook in pounds"* → closeness **0.489**

The first question is closer in meaning, even though it shares almost no words with the piece.
(Closeness goes from 0 to 1; it's called *cosine similarity*.)

**3 rules from my teacher, and how I follow them:**
1. **AI work goes through the waiting line (step 2):** every piece = 1 `embed-chunk` task, done by the worker,
   retried 3 times if it fails.
2. **Never twice (cache):** a **notebook** table `embedding_cache` keeps every fingerprint, organized by the
   fingerprint of the text (*hash*). Same text → the AI is not asked again (`-> from notebook`).
3. **Cost:** everything runs on my own computer with Ollama → **$0**. One fingerprint takes about 0.12 seconds.

**Where things are stored:**
- **PostgreSQL** (`chunks` table): the piece's text, book, version, web address, heading.
- **Qdrant**: only the 768 numbers + a small label (piece id, book id, version, site, web address,
  mode, active), so it can filter, for example "only Standard Ebooks".

**Why Qdrant and not pgvector?** pgvector (the add-on that would put fingerprints inside PostgreSQL)
has no Windows version for my PostgreSQL 19. Qdrant is a free program I just run, it's made for this
job (fast search, filters on site), and it has an official JavaScript library.

**Why these models?** nomic-embed-text is small (274 MB), free, runs offline, and is good at search.
Alternative: OpenAI's `text-embedding-3-small` (paid and online). For answers I use `llama3.2:3b`
(small and fast). Alternative: a bigger model like `llama3.1:8b` (better, but slower on my computer).
All model calls are in **one file** (`src/models.js`), so I can swap the model by changing one setting.

📁 **FILES:**
- `src/models.js` (new): the **one place** that talks to the AI: `embed(text)` and `chat(prompt)`.
- `src/vectorStore.js` (new): the one place that talks to Qdrant (save, search, switch off old pieces).
- `src/jobs.js` (new): what the worker does for each kind of task (`hello`, `embed-chunk`).
- `scripts/embed-all.js` (new): adds one `embed-chunk` task for every piece without a fingerprint (`npm run embed-all`).
- `scripts/worker.js` (changed): uses `src/jobs.js`, does 2 fingerprints at a time, prints a line every 100 tasks.
- `src/queue.js` (changed): the new task kind `embed-chunk`, and adding many tasks at once.
- `db/schema.sql` (changed): the notebook table `embedding_cache`, and `embedded_at` (when a piece got its fingerprint).
- `src/config.js`, `.env.example` (changed): Ollama/Qdrant addresses and model names.
- `package.json` (changed): installs `@qdrant/js-client-rest` (the Qdrant library), adds `npm run embed-all`.

✅ **HOW TO CHECK:**
1. Qdrant must be running: `cd C:\qdrant; .\qdrant.exe` (leave the window open).
2. `npm.cmd run chunk-all` (if not done yet).
3. Window 1: `npm.cmd run worker`
4. Window 2: `npm.cmd run embed-all` → `Added 8000+ "embed-chunk" jobs to the waiting line.`
5. Window 1 prints a line every 100 tasks: `[embed-chunk] try 1 of 3: piece … -> new (100 done)`. About 15 minutes.
6. Open http://localhost:6333/dashboard → collection `chunks` with thousands of points (points = fingerprints).
7. Run `npm.cmd run embed-all` again → `Every active piece already has its fingerprint.`

💬 **For my report/video:** "Each chunk is embedded with nomic-embed-text through Ollama, as a queued
job with retries. Embeddings are cached by the text's hash, so unchanged text is never embedded twice.
Vectors and a small payload are stored in Qdrant, text and metadata in PostgreSQL. Total cost: $0."

---

## 6. Search with words AND meaning together ("hybrid search")

🎯 **WHAT:** One search that asks **two detectives**, word search and meaning search, and **mixes
their two lists into one** best list. I can also choose one site only.

❓ **WHY:** Each detective misses things:
- 🔍 **Word search** (my Phase 1 PostgreSQL full-text search) misses different words: "priest" ≠ "monk".
- 🧠 **Meaning search** (Qdrant, step 5) can miss exact names and codes ("Scott Pilgrim #1", a UPC code).

Together they miss much less. My teacher asks for exactly this: *combine keyword search with vector search*.

📚 **EXAMPLE (real result):** I search *"Jane Austen novel about marriage"*:

| place | piece | word place | meaning place | mixed score |
|---|---|---|---|---|
| 1 | Pride and Prejudice > Description | 4 | 1 | 0.03202 |
| 2 | Pride and Prejudice > Book details | 3 | 4 | 0.03150 |
| 3 | Jane Eyre > Description | 6 | 3 | 0.03102 |

**How the lists are mixed: RRF** (*reciprocal rank fusion*). Each list gives a piece points for its place:
**1 / (60 + place)**. 1st place = 1/61, 2nd = 1/62, … A piece found by **both** detectives collects points
**twice**, so it rises to the top. Pride and Prejudice > Description: 1/(60+4) + 1/(60+1) = **0.03202**.
(60 is the usual number: it stops one list's 1st place from winning alone.)

**Word search on pieces:** a piece matches if it contains **any** of the question's words (an "OR" search),
and pieces with more and rarer matching words rank higher. It uses the same PostgreSQL technology as
Phase 1 (*tsvector* + *GIN index*), but on each piece instead of each whole page.

**AI never runs inside the API:** the question's meaning fingerprint is made by the **worker**. The search
puts a task `embed-query` in the waiting line and waits for its answer (about 0.2 s). Questions have
**their own waiting line**, so they never wait behind thousands of piece tasks.

**Speed fix:** the worker first paused 1 second between two tasks (only ~2 fingerprints per second).
I turned on pg-boss's "burst" setting: when many tasks wait, it takes the next one at once → **~22 per second**.

📁 **FILES:**
- `src/hybridSearch.js` (new): asks both detectives and mixes the lists with RRF.
- `src/queue.js` (changed): `runJobAndWait`: put a task in the line and wait for its result; new task kind `embed-query`.
- `src/jobs.js` (changed): the `embed-query` task (fingerprint of a question).
- `scripts/worker.js` (changed): gives tasks' results back to the API; "burst" speed setting.
- `src/api.js`, `src/openapi.js` (changed): new web address `GET /search/hybrid?q=&site=&mode=&limit=` (login needed), shown in Swagger (`/docs`).
- `scripts/search.js` (new): try it in PowerShell (`npm run search -- "..."`).
- `test/hybridSearch.test.js` (new): 3 automatic checks of the mixing rule.

✅ **HOW TO CHECK** (the worker must be running):
- `npm.cmd run search -- "book about a wicked priest"` → a table with *word place*, *meaning place*, *mixed score*; *The Italian* near the top.
- `npm.cmd run search -- "Agatha Christie" --site onlinebooks` → only Online Books Page results.
- http://localhost:3000/docs → log in → `GET /search/hybrid` → *Try it out*.
- `npm.cmd test` → `pass 59`, `fail 0`.

💬 **For my report/video:** "Hybrid retrieval combines PostgreSQL full-text search and Qdrant vector search
on the chunks, merged with reciprocal rank fusion, score = sum of 1/(60 + rank), with an optional site filter.
The question's embedding is computed by the worker through the queue, never inside the API request."

---

## 7. Ask a question → answer with numbered sources, or "I don't know"

🎯 **WHAT:** I type a question. The system finds the best pieces (step 6), numbers them [1], [2], [3]…,
and the AI (**llama3.2:3b**, on my computer) writes a short answer **using only those pieces**, putting the
source number after each sentence. I get the answer + the list of sources, each with its **web address** and
a **short quote**.

❓ **WHY:** It's the heart of Phase 2. Without rules, an AI **invents** answers and nobody can check them.
My teacher requires:
1. **Only from the pieces**: the AI may not use its own memory.
2. **Every fact has a source**: link + short quote.
3. **Fake sources are removed**: if the AI writes [9] but got only 8 pieces, my code deletes [9].
4. **"I don't know"** when the pieces don't contain the answer. If the AI's answer has **no valid source at
   all**, my code doesn't trust it and also answers "I don't know".
5. **Two sites in one answer**, citing both.

📚 **EXAMPLES (real results):**

*"How many words does the Standard Ebooks edition of Pride and Prejudice have, and which subjects does The
Online Books Page list for it?"*
> The Standard Ebooks edition of Pride and Prejudice has 121,970 words **[1]**. The Online Books Page lists …
> Social classes -- Fiction, Young women -- Fiction, Courtship -- Fiction … **[2][3]**.
- [1] standardebooks.org/ebooks/jane-austen/pride-and-prejudice: *"Word count: 121970"*
- [2] onlinebooks…lookupid?key=olbp110795: *"Subjects: Bennet, Elizabeth (Fictitious character) -- Fiction…"*

→ **two sites, both cited** ✅

*"What is the price of The Italian in dollars?"* → **"I don't know: the sources I found do not contain the answer."** ✅

**How it works, in 4 moves:**
1. **Find** the 8 best pieces with hybrid search, **at most 2 per page**, so one page can't take all the places
   and the other site gets a chance.
2. **Build the instructions** for the AI (the *prompt*) from `prompts/answer.txt`: the rules + the numbered pieces,
   each labelled with its website and book + the question.
3. The **worker** asks the AI (task `answer-question` in the waiting line). The API only waits for the result.
4. **Check the answer:** remove fake source numbers; no valid source → "I don't know"; for each cited source,
   pick a short quote: the line of that piece that best matches the sentence citing it.

**Problems found while testing, and fixed:**
- **Junk pieces won.** Every Standard Ebooks page has the same sections ("Read free", "Improve this ebook",
  "A brief history of this ebook"…). They contain the word "ebook", so for "…on Standard Ebooks?" they filled
  all 8 places. **Fix:** these "website furniture" sections are no longer cut into pieces
  (pieces went from ~7,900 to ~4,900), and in word search the **heading** ("Pride and Prejudice > Book details")
  now counts more than the rest of the text.
- **The AI was too slow the first time** (loading into memory). **Fix:** keep it loaded for 30 minutes.
- **Long prompts were silently cut** by Ollama (its default reading size is small). **Fix:** `num_ctx: 8192`.

📁 **FILES:**
- `prompts/answer.txt` (new): the instructions (prompt) given to the AI.
- `src/ask.js` (new): find pieces, build the prompt, ask the worker, remove fake sources, "I don't know", quotes.
- `src/jobs.js`, `src/queue.js`, `scripts/worker.js` (changed): the new task `answer-question`.
- `src/api.js`, `src/openapi.js` (changed): new web address `POST /ask` with `{"question": "..."}` (login needed).
- `scripts/ask.js` (new): `npm run ask -- "question"`.
- `src/chunker.js` (changed): skips the "website furniture" sections. `db/schema.sql`: heading counts more in word search.
- `src/models.js` (changed): keeps the AI loaded, reads longer prompts.
- `scripts/chunk-all.js` (changed): `--rebuild` starts the pieces from zero (the fingerprint notebook is kept).
- `test/ask.test.js` (new): 6 checks, for example "fake source [9] is removed". `test/chunker.test.js`: +1 check.

✅ **HOW TO CHECK** (worker running):
- `npm.cmd run ask -- "Who wrote The Italian, and what subjects does The Online Books Page list for it?"`
  → answer with [numbers] + sources with links and quotes.
- `npm.cmd run ask -- "What is the price of The Italian in dollars?"` → "I don't know…"
- http://localhost:3000/docs → `POST /ask` → *Try it out*.
- `npm.cmd test` → `pass 66`, `fail 0`.

💬 **For my report/video:** "The /ask endpoint retrieves 8 chunks with hybrid search (at most 2 per page),
and a worker job asks llama3.2 to answer only from them, citing [numbers]. Citations to chunks that were not
retrieved are removed, an answer with no valid citation becomes 'I don't know', and each citation shows its
URL and a short quote. It answers questions that need two sites, citing both."

---

## 8. When a page changes, update only that page (re-indexing)

🎯 **WHAT:** When the crawler saves a **new version** of a book page (its content changed on the website, or the
page disappeared), it automatically adds a task **"re-cut this page"** (`chunk-document`) to the waiting line.
The worker then cuts **only that page** again, **switches off** its old pieces (in PostgreSQL **and** in Qdrant)
and adds fingerprint tasks for the new pieces.

❓ **WHY:** Without it, when a price changes on a website, my system keeps answering with the **old price**,
because the old pieces are still there. My teacher asks: *"only that page is re-chunked and re-embedded, and its
old chunks stop being retrieved"*, and the video must show *"a changed page updating the answer"*.

📚 **EXAMPLE (real test with my demo site):**

| | the answer to "What is the price of the paperback of The Time Machine?" | pieces |
|---|---|---|
| before | "… is **5.99** [1]" | version 3: ON |
| the file now says 4.99 → `npm run crawl -- --new --mode incremental --sites demo` | worker: `The Time Machine version 4 -> … older pieces switched off` | version 3: **off**, version 4: **ON** |
| after | "… is **4.99** [1]" ✅ | |

Old pieces are **not deleted**, only switched off (`active = false`), so I can still see what the old version said.
Pieces whose text didn't change ("By H. G. Wells, 1895.") get their fingerprint **from the notebook**, so the AI
isn't asked again.

**Two places to switch off, and a safety net:**
- PostgreSQL: `chunks.active = false` → word search ignores them.
- Qdrant: the label `active: false` → meaning search ignores them.
- Safety net: before showing results, the search checks again in PostgreSQL that every piece is still active.

**Problem found while testing, and fixed:** the AI answered *"costs 5.99 [1]. I don't know if this is for a
specific edition"*, and my check saw "I don't know" and threw the whole answer away. Now it's only a refusal
when the answer **starts** with "I don't know", and the prompt tells the AI never to add it to a real answer.

📁 **FILES:**
- `src/crawler.js` (changed): after saving a new/changed/removed page, adds a `chunk-document` task (after the
  database transaction, and a queue problem never stops the crawl).
- `src/jobs.js` (changed): the `chunk-document` task: re-cut, switch off old pieces in Qdrant, add `embed-chunk` tasks.
- `src/vectorStore.js` (changed): switch off **all** pieces of a removed page.
- `src/hybridSearch.js` (changed): the safety net (only active pieces are shown).
- `src/queue.js` (changed): the new task kind. `scripts/crawl.js`, `scripts/crawl-authors.js`: close the queue at the end.
- `scripts/show-pieces.js` (new): shows the pieces of a page, ON/off (`npm run pieces -- "The Time Machine"`).
- `src/ask.js`, `prompts/answer.txt`, `test/ask.test.js` (changed): the "I don't know" fix.

✅ **HOW TO CHECK** (3 windows: `npm.cmd run worker`, `npm.cmd run demo-server`, and one for commands):
1. `npm.cmd run ask -- "What is the price of the paperback of The Time Machine?" --site demo` → the current price.
2. Change the paperback price in `demo-site/books/the-time-machine.html` (for example 4.99 → 6.50) and save.
3. `npm.cmd run crawl -- --new --mode incremental --sites demo` → `changed 200 …the-time-machine.html`.
4. Worker window: `[chunk-document] … The Time Machine version 5 -> … older pieces switched off`.
5. `npm.cmd run pieces -- "The Time Machine"` → old version **off (old)**, new version **ON (used)**.
6. Ask again (step 1) → the **new** price.

💬 **For my report/video:** "When the crawler stores a new version, it queues a chunk-document job: only that page is
re-chunked, its old chunks are marked inactive in PostgreSQL and in Qdrant so they are never retrieved again, and
only new text is embedded thanks to the hash cache. Here the price changes from 5.99 to 4.99 and the answer follows."

---

## 9. The exam: 30 test questions and a score

🎯 **WHAT:** A file with **30 questions** about my real books, each with its **correct answer**, its **key facts**
and the **web page(s)** that contain it. A program asks all 30 through my API and gives a **score per type of
question**. It runs twice, with small pieces ("section") and with big pieces ("merged"), to compare them.

❓ **WHY:** Without a test, nobody knows if the system is good. Part B is worth 15 points: *"30 checked questions,
metrics per category"*. It also gives real numbers and real failures for my report.

📚 **EXAMPLE, the 5 types of questions:**

| Type | How many | Example |
|---|---|---|
| Single fact | 10 | *How many words does the Standard Ebooks edition of Pride and Prejudice have?* → 121,970 |
| Two sites (multi-source) | 6 | *What is the price of The Picture of Dorian Gray on Books to Scrape, and how many words does the Standard Ebooks edition have?* → £29.70 + 79,057 |
| Two steps (multi-hop) | 8 | *Who wrote The Murder at the Vicarage, and when was that author born and when did she die according to The Online Books Page?* → find the author first (Agatha Christie), then her dates (1890–1976) |
| List | 2 | *List all the books by the philosopher David Hume on Standard Ebooks.* (trap: **Fergus** Hume is another author) |
| Impossible | 4 | *What is the ISBN of the Standard Ebooks edition of Pride and Prejudice?* → must say "I don't know" |

**"Checked against the pages":** `npm run eval:check` opens each question's source pages **in my database** and
confirms that every key fact is really written there, and that the impossible questions really have **no**
answer there. All 30 passed.

**The 3 scores:**
1. **Recall@5**: was a correct page among the **first 5 pieces found**? (Did the *search* work?)
2. **Correct**: does the answer contain **all** the key facts, without refusing? (Did the *answer* work?)
   For impossible questions, correct = it said "I don't know".
3. **Refused**: how many answers were "I don't know".

**My results (13 December 2026):**

| Type | Recall@5 | Correct (automatic) | Correct (by hand) |
|---|---|---|---|
| Single fact | 100% | 100% | 10/10 |
| Two sites | 100% | 100% | 5/6 |
| Two steps | 100% | 88% | 5/8 |
| List | 100% | 50% | 1/2 |
| Impossible (refused) | – | 75% | 3/4 |
| **All** | **100%** | **90%** | **24/30 = 80%** |

- The search **always** found a right page in the top 5. The mistakes come from the small AI (3B), not the search.
- All 6 two-site answers cited **two different sites**.
- No answerable question was wrongly refused.

**Hand check:** I read all 30 answers. My automatic grader agreed with the human verdict on **27/30 (90%)**. It was
too generous on 3 answers (it found the key words, but the answer also said something wrong).

**Small vs big pieces:** same correctness (27/30). Small pieces put the right page **1st** a bit more often
(23 vs 22 of 26). Big pieces are faster (2.5 s vs 3.3 s per question) and need 56% fewer pieces.
→ I keep **small pieces ("section")** as the default.

**The 3 failures, in simple words:**
1. **H02 (two steps):** it had the right pages but took the call number from the **wrong** source.
2. **L01 (list):** a list needs **all** of Christie's pages, but the AI only gets 8 pieces, and it mixed up the two sites.
3. **U03 (impossible):** asked for the number of **pages**, it gave the number of **words** instead of saying "I don't know".

📁 **FILES:**
- `eval/questions.json` (new): the 30 questions (type, question, expected answer, key facts, source URLs).
- `eval/check-questions.js` (new): checks every question against the pages in my database (`npm run eval:check`).
- `eval/run.js` (new): asks all 30 through the API and prints the score table (`npm run eval -- --mode section`).
- `eval/results-section.json`, `eval/results-merged.json` (new): every answer, its sources and scores.
- `eval/RESULTS.md` (new): the tables, the comparison, the failures and the hand check, ready for the report.
- `package.json` (changed): `npm run eval` and `npm run eval:check`.

✅ **HOW TO CHECK** (window 1: `npm.cmd run worker`, window 2: `npm.cmd start`):
- `npm.cmd run eval:check` → `All 30 questions checked against the pages ✓`
- `npm.cmd run eval -- --mode section` → one line per question (`R✓ ✓ correct …`), then the score table. About 2 minutes.
- `npm.cmd run eval -- --mode merged` → the same for big pieces.

💬 **For my report/video:** "I wrote 30 questions from my own pages and checked each one against the stored pages.
Retrieval found a correct source in the top 5 for every answerable question. Answers were 90% correct by my rules
and 80% by hand; the failures are multi-step reasoning, listing and one refusal, which come from the small local model."

---

## 10. Five new tables for clean book facts (Track 2 starts)

🎯 **WHAT:** I made **5 empty tables** (a table = a spreadsheet inside the database) where books, authors and
subjects will be stored as **clean, separate records**, like a school register instead of a pile of report cards.

| Table | One row = | Example |
|---|---|---|
| `book` | one book, **only once** | *Oliver Twist* |
| `author` | one writer, **only once**, with birth and death years | *Charles Dickens, 1812–1870* |
| `book_author` | who wrote which book | Dickens → *Oliver Twist* |
| `book_subject` | what the book is about | *Oliver Twist* → *Orphans* |
| `book_source` | which web page shows the book, with that page's facts | Standard Ebooks page: 159,000 words |

❓ **WHY:** Today a book is just text on 2 pages. You can't exactly ask "all books by Dickens" or "authors born
before 1800". With tables:
- numbers are stored as numbers (**typed columns**), so we can sort and filter
- links must point to rows that really exist (**foreign keys**), so the data can't break.

The teacher requires 3–5 such tables for Track 2.

📚 **EXAMPLE:** *Pride and Prejudice* is on Standard Ebooks ("Jane Austen") and on the Online Books Page
("Austen, Jane, 1775-1817"). After step 11 it will be **1** book, **1** author (born 1775, died 1817), and **2**
`book_source` rows, one per page.
Every link row also keeps **where the fact came from** (**provenance**): the page address, the page version and
the exact words that prove it.

📁 **FILES:**
- `db/migrations/001_track2_tables.sql` (new): creates the 5 tables. A **migration** = a file that changes the database's structure.
- `scripts/migrate.js` (new): runs each migration file **once**, all or nothing (`npm run migrate`).
- `docs/track2-schema.md` (new): every table and column explained, for the report.
- `README.md` (changed): "Track 2 — Structured extraction" section.
- `package.json` (changed): `npm run migrate`.

✅ **HOW TO CHECK:**
- `npm.cmd run migrate` → `Applied 001_track2_tables.sql` the first time, then `001_track2_tables.sql: already applied`.
- `npm.cmd run count` → the same page counts as before (nothing old was touched).
- `npm.cmd test` → all tests pass.

💬 **For my report/video:** "For Track 2 I designed five tables (book, author, book_author, book_subject,
book_source) with typed columns and foreign keys; every fact keeps its source page, page version and supporting
text, so each record can be traced back to the web page it came from."

---

## 11. Fill the tables: read the book facts from every page

🎯 **WHAT:** A job (a task in the waiting line) reads each page's facts and puts them in the 5 tables.
- Facts in a **fixed spot** of the page (author, years, subjects, words, price…) are copied **without AI**.
- The **AI** is used for only one thing: **where and when** the story happens, from the short description.

❓ **WHY:** Empty tables can't answer anything. Fixed spots are always right, so we use them first.
The small AI sometimes invents things, so every AI answer is **checked**, and bad answers are rejected and written down.

📚 **EXAMPLE:**
- Online Books: "Austen, Jane, **1775-1817**" + Standard Ebooks: "Jane Austen" → **1** author, *Jane Austen (1775–1817)*.
- *Pride and Prejudice* → **1** book with **2** sources: 121,970 words (Standard Ebooks) and call number PR4034 .P7 (Online Books).
- Description "A **Regency-era** novel of manners…" → the AI says period = "Regency-era" ✅ (it is written there).
- Description "a young **Scottish** man…" → the AI says place = "Scotland" ❌ **rejected**: "Scotland" is not written there, it's a guess.
- **Updates:** if the page "A Light in the Attic" changes (new title, new price), its old facts and the old book are deleted.

Each AI answer goes through 2 checks:
1. **Zod** (a checker) makes sure the answer has exactly the shape `{"place": text or null, "period": text or null}`.
2. Each value must really be **written in the description**.

Rejected answers go to `logs/llm-rejected.jsonl` and are never saved.

**Result:** 780 books, 340 authors, 939 page sources, 158 books merged from 2+ sites, 157 AI facts saved, 14 AI answers rejected.

📁 **FILES:**
- `src/extract.js` (new): reads the fixed-spot facts and turns author names into a matching key ("austen jane").
- `src/extractLlm.js` + `prompts/extract.txt` (new): asks the AI, checks the answer (Zod + "is it written there?"), logs rejects.
- `src/entityStore.js` (new): saves into the 5 tables, reuses existing books/authors, removes old-version facts and orphans (records no page supports).
- `src/jobs.js`, `src/queue.js`, `scripts/worker.js` (changed): new jobs `extract-document` and `extract-llm`. A changed page is re-read automatically.
- `scripts/extract-all.js` (new): `npm run extract-all` queues all pages.
- `scripts/show-entities.js` (new): `npm run entities` shows counts and one book with its proof.
- `scripts/demo-update-facts.js` (new): `npm run demo:update-facts` shows old facts disappearing.
- `test/extract.test.js`, `test/extractLlm.test.js` (new): 11 tests.

✅ **HOW TO CHECK** (window 1: `npm.cmd run worker`):
- `npm.cmd run extract-all` → `Added 939 "extract-document" jobs`, then wait about 10 minutes for the AI part.
- `npm.cmd run entities` → the counts, then *Pride and Prejudice*: 1 author (1775–1817), 2 sources, subjects, period "Regency-era".
- `npm.cmd run demo:update-facts` → step 2 shows the new price and category, and **0** books with the old title. Step 3 is back to normal.

💬 **For my report/video:** "Facts are read from the page's fixed spots first; the local AI is only used for where and
when the story happens, and its JSON answer is checked with Zod and against the description, so invented values are
rejected and logged. Every row keeps its source page, version and proof, and facts from an old page version are removed."

## 12. One book = one record: merging, and checking 20 merges by hand

🎯 **WHAT:** Make sure the same book or author found on several pages is saved **once**, and check 20 merges by hand.

❓ **WHY:** The assignment asks for it ("hand-check 20 merges"). And looking for mistakes found **2 kinds of missed merges**:
- Surnames with a small word in front: Online Books writes "**Van Dine**, S. S.", Standard Ebooks "S. S. Van **Dine**" → the book was saved **twice**.
- First names written differently: "**M.** Artsybashev" and "**Mikhail** Artsybashev" → the author was saved **twice**.

📚 **EXAMPLE — the rules:**
- **Book:** same main title + same **last word** of the author's surname ("Van Dine" → "dine"). *Walden* = *Walden: or, Life in the Woods*.
- **Author, rule 1:** same name, in any order ("Austen, Jane" = "Jane Austen"), or a spelling we already know (alias).
- **Author, rule 2 (looser):** only for two names on the **same book**: same surname, and the first names **fit**:
  "M." fits "Mikhail", "Mrs." and "Baroness" are ignored. "Jacob Grimm" ≠ "Wilhelm Grimm" ("Jacob" does not fit "Wilhelm").
  The two rows become one; the other spelling is kept in `aliases`, so the next page that writes it that way finds the same person.

**Also fixed — the AI cache:** a description where the AI found nothing was sent to the AI **again** on every re-run.
Now the AI's answer is saved in `extraction_cache` (key = fingerprint of prompt + description). Same text → AI is never asked twice.

**Result:** 773 books (was 780: 7 duplicates merged), 327 authors (was 340: 13 merged), 165 books on 2+ sites (was 158).
**Hand check: 20 of 20 merges correct.** 1 real miss found: *Tracks in the Snow* — "Benson" on one site, "Charnwood" on the other
(Godfrey Benson became Lord Charnwood: a title name, no spelling rule can catch it).

📁 **FILES:**
- `src/extract.js` (changed): `lastKey` for the book key, and `looseSameAuthor` (rule 2).
- `src/entityStore.js` (changed): rule 1 checks aliases too, rule 2 merges two author rows (`mergeAuthors`); AI facts move with the page.
- `db/migrations/002_author_aliases.sql` (new): `aliases` and `alias_keys` columns on `author` (still 5 tables).
- `db/migrations/003_extraction_cache.sql` (new) + `src/jobs.js` (changed): the AI answer cache.
- `scripts/merge-check.js` (new): `npm run merge-check` picks 20 merges (loosest first) → `eval/merge-check.md`.
- `eval/merge-verdicts.json` (new): my hand verdicts + a note for each, kept when the script runs again.
- `docs/track2-schema.md` (changed): identity rules + cache. `test/extract.test.js`: 2 new tests (79 in total).

✅ **HOW TO CHECK:**
- `npm.cmd run merge-check` → `Hand verdicts: 20 correct of 20 checked. Possible missed merges: 5.` Open `eval/merge-check.md`.
- `npm.cmd run entities -- "Sanine"` → **1** author *M. Artsybashev*, with both spellings as proof.

💬 **For my report/video:** "The same entity on several pages becomes one record. Books match on main title + surname; authors
match on their normalized name, or — a looser rule only inside the same book — on surname plus compatible first names, keeping
the other spellings as aliases. I hand-checked the 20 loosest merges: 20 were correct; I also list possible missed merges,
with one real miss (an author known by a peer title)."

## 13. Open the clean tables to the outside: GET /entities

🎯 **WHAT:** 2 web addresses that give the clean records to the website (and to anyone with a login):
- `GET /entities/books` (or `authors`, `subjects`) → a **list**, with **filters**, **sorting** and **pages**.
- `GET /entities/books/31` → **one record** with everything related to it, and **where each fact comes from**.

❓ **WHY:** The assignment asks for exactly these 2 addresses (Track 2). The facts were in the database, but only code could see them.
The entity browser screens (step 14) will read from here. Same login as the rest: no token → 401.

📚 **EXAMPLES:**
- `/entities/books?multiSite=true&sort=-words` → the 165 books found on 2+ sites, longest first (*Pelle the Conqueror*, 425,713 words).
- `/entities/books?site=books&minRating=5&maxPrice=20&sort=price` → 10 five-star shop books under £20, cheapest first.
- `/entities/books?subject=Regency&kind=period` → *Pride and Prejudice* (period read by the AI).
- `/entities/authors?q=Mikhail` → *M. Artsybashev*, found through his other spelling (alias).
- `/entities/books/45` → *Sanine*: 1 author with 2 proofs (one per site), each with page link, version and the exact words.
- Mistakes get a clear answer: `?sort=colour` → 400 "Sorts for books: title, words, price…"; `/entities/dragons` → 404.

📁 **FILES:**
- `src/entities.js` (new): `parseListQuery` (checks filters, no database), the 3 list queries, the 3 detail queries.
  User text never goes into SQL directly: every value is a `$1, $2…` placeholder.
- `src/api.js` (changed): the 2 routes. `src/openapi.js` (changed): the Swagger pages, one per type, every filter is a box.
- `test/entities.test.js` (new): 4 tests (83 in total). `README.md`: API table.

✅ **HOW TO CHECK:** `npm.cmd start`, open http://localhost:3000/docs, log in (Authorize), open **Entities** → `GET /entities/books`,
type `artsybashev` in **author**, Execute → 1 book, *Sanine*.

💬 **For my report/video:** "GET /entities/:type gives filtered, sorted, paginated lists of books, authors and subjects;
GET /entities/:type/:id gives one record with its related records, and every fact carries its source URL, page version and supporting text."

## 14. The screens: Ask the Librarian + the Records Room

🎯 **WHAT:** 2 new screens in the website (menu: **Ask** and **Records**):
- **Ask**: type a question → the answer, with small numbers **[1] [2]** that open the page the fact came from.
  Under it, the list of sources with the exact sentence that was used.
- **Records**: the clean books, authors and subjects in tables. Filter boxes, **click a column title to sort**
  (click again = the other direction), page numbers. Click a name → its record page with **related records**
  (a book's authors and subjects, an author's books) and **source links** with the proof words.

❓ **WHY:** The assignment asks for an "Ask page" with numbered citations that open the source page, and (Track 2)
an "entity browser": a list per type with filters, sorting and pagination, and a detail page with related records and source links.

📚 **EXAMPLES:**
- Ask "Who wrote The Italian, and when was the author born?" → "Ann Radcliffe wrote The Italian [1][2]…" (about 18 seconds, local AI).
- Ask "What is the ISBN of Sanine?" → **Not in our books**: "I don't know: the sources I found do not contain the answer."
- Records → Books → tick "Only books on 2+ sites", click **Words** → 165 merged books, longest first.
- Sanine's record → 1 author with 2 proofs: "Artsybashev, M. (Mikhail), 1878-1927" (Online Books) and "Mikhail Artsybashev" (Standard Ebooks).

Also fixed: "← Back" on a book page always went to the Catalog (a variable called `history` hid the browser's history).

📁 **FILES:**
- `public/phase2.js` (new): the Ask screen, the Records list, the record pages. All text goes through `esc()` (no HTML injection),
  outside links through `safeUrl()` (only http/https).
- `public/app.js` (changed): menu + router know `#/ask`, `#/records/...`, `#/record/...`; Back button fix.
- `public/index.html` (changed): menu links, loads `phase2.js`. `public/style.css` (changed): sections 14–15.

✅ **HOW TO CHECK** (`npm.cmd start` + `npm.cmd run worker` + Qdrant): open http://localhost:3000, log in,
- **Ask** → click an example question → wait for the answer → click **[1]** → the source page opens in a new tab.
- **Records** → type `Austen` in Author → **Filter** → click *Pride and Prejudice* → 2 pages, author with years, period "Regency-era" (AI).

💬 **For my report/video:** "The Ask page shows the answer with numbered citations that open the source pages, and refuses when
the sources don't contain the answer. The Records room is the Track 2 entity browser: filter, sort and page through books,
authors and subjects; every record shows its related records and the source links that prove each fact."

## 15. Hand-in: the report, the database copy, the video plan

🎯 **WHAT:** Everything the assignment wants handed in, besides the code:
1. **Report**: the Phase 1 report got a **Phase 2 part** (sections 8–14), with 2 new pictures:
   the architecture, and the journey "from a web page to a cited answer" (sequence diagram).
2. **Database copy** (*dump*): one file, `db/dump/scraper.dump` (36 MB), made with `npm run db:dump`.
3. **Video plan**: `docs/video-plan.md`, a 10-minute script with the questions to ask.

❓ **WHY:** The PDF's list of deliverables: *"updated repository, eval/questions.json with results, ontology or schema
document, prompt templates in the repository, a database dump, the report and the video link."*

📚 **WHAT THE REPORT SAYS (the 5 required parts):**
| Required | Report section | In one line |
|---|---|---|
| Architecture + sequence diagram | 9 | Figures 3 and 4: crawler and API only add jobs; the worker does all AI work |
| Chunking + comparison | 10 | "section" vs "merged": same correctness (27/30), section ranks the right page 1st more often |
| Models, one alternative each, cost | 11 | nomic-embed-text (vs OpenAI), llama3.2:3b (vs llama3.1:8b), Qdrant (vs pgvector); **$0** |
| Schema + merge check | 12 | 5 tables, provenance on every fact, **20/20 merges correct**, 1 real miss explained |
| Evaluation per category | 13 | Recall@5 100%, 27/30 by rules, 24/30 by hand, 3 failures explained |

**The database copy leaves out 2 things on purpose:** the **passwords** (users table data: must not be on GitHub;
`npm run db:setup` makes the accounts again) and the **job queue history** (pg-boss rebuilds it).
I tested it: restored into a new empty database → 942 documents, 4,857 pieces, 7,975 fingerprints, 773 books, 327 authors.
**Fixed while testing:** after a restore, Qdrant is empty but every piece says "done", so `npm run embed-all` did nothing.
Now it notices that Qdrant is empty and stores all pieces again **from the notebook** (no AI needed).

📁 **FILES:**
- `docs/report.html` (changed): sections 8–14. `docs/report.pdf`: printed with Edge (PDFs are not in git; hand it in yourself).
- `scripts/db-dump.js` (new) + `db/dump/scraper.dump` (new): `npm run db:dump`.
- `scripts/embed-all.js` (changed): refills an empty Qdrant.
- `docs/video-plan.md` (new): what to start, what to show, what to say, minute by minute.
- `README.md` (changed): a "Phase 2 deliverables" table and how to restore the dump.

✅ **HOW TO CHECK:**
- Open `docs/report.pdf` → after the Phase 1 sections, a new title "Web Scraper — Phase 2" (15 pages in total).
- `npm.cmd run db:dump` → `Written db\dump\scraper.dump (36.1 MB)`.
- Read `docs/video-plan.md`, then record. Put the video link in the README.

💬 **For my report/video:** "Everything is in the repository: code, migrations and schema document, prompt templates,
the 30 questions with results, the merge check, a database dump, the report, and the video."
