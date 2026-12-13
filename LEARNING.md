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
