# LEARNING.md — Phase 2, step by step

My study notes for Phase 2. Each section is one idea: what it is, a simple explanation,
an example with my book data, and where it lives in my project.

My choice: **Track 2 — Structured extraction** (no GraphRAG).

---

## Step 0 — Understanding the assignment

**Concept:** RAG (Retrieval-Augmented Generation = "look things up first, then answer").

**Simple explanation:** An AI model (a program that writes text) can invent things.
With RAG, before it answers, we first *search* our own crawled pages for the most useful
small pieces of text, give it only those pieces, and tell it: "answer ONLY from these,
and say which page each fact came from". If the pieces don't contain the answer, it
must say "I don't know".

**My book example:** Question: *"Who wrote The Italian?"*
1. Search my pages → find the Standard Ebooks page of *The Italian*.
2. Give that piece of text to the AI.
3. Answer: *"Ann Radcliffe [1]"*, where [1] is a link to that page.

**Where in my project:** not built yet (comes in the next steps).

---

## Step 0b — Qdrant, the "vector database"

**Concept:** vector database (a database that finds texts with a *similar meaning*,
not just the same words).

**Simple explanation:** A computer can turn a sentence into a long list of numbers
(an "embedding" = a meaning-fingerprint). Sentences that mean similar things get
similar numbers. Qdrant is a program that stores these number-lists and quickly finds
the closest ones to a question.

Normal word search (what I built in Phase 1) only finds pages that contain the *same
words*. Qdrant can also find pages with the *same meaning* but different words.

**My book example:** I search *"scary old castle story"*. Word search finds nothing
if no page uses those exact words. Qdrant can still find *The Italian* ("gothic
romance... a scheming monk"), because the *meaning* is close.

**What we did:** Qdrant was not on my computer. We downloaded the official version
(v1.20.3) from Qdrant's GitHub page into `C:\qdrant\` (outside my project) and started it.
It runs at http://localhost:6333 (localhost = my own computer, 6333 = its "door number").

**Where in my project:** not used in the code yet. To start it after a restart:
`cd C:\qdrant; .\qdrant.exe`

---

## Step 0c — Why my sites need more overlap (planned, not built yet)

**Concept:** overlap (the same book or author appearing on more than one site).

**Simple explanation:** Some test questions must use facts from TWO sites.
That only works if both sites talk about the same books or authors. Right now my
three sites share almost nothing.

**My book example:** Standard Ebooks has *The Italian* by Ann Radcliffe. If the Online
Books Page also has a page about *The Italian*, I can ask: *"Which subjects do Standard
Ebooks and The Online Books Page give for The Italian?"* and cite both sites.

**Plan:** for each of the 202 authors on Standard Ebooks, use the Online Books Page's
author search and save the books that ALSO appear on Standard Ebooks. We'll respect
its rules (robots.txt) and wait 5 seconds between pages.

**Where in my project:** not built yet. It will be `scripts/crawl-authors.js`.
