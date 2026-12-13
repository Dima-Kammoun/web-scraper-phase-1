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
