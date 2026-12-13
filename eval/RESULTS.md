# Evaluation results (Part B)

- **Questions:** 30 in `eval/questions.json`, built from the crawled pages and each checked against
  the stored pages with `npm run eval:check`: 10 single fact, 6 multi-source, 8 multi-hop, 2 listing,
  4 unanswerable.
- **How it runs:** `npm run eval -- --mode section|merged` sends every question to the API (`POST /ask`,
  logged in as the viewer). Full answers, citations and retrieved URLs are in `results-section.json`
  and `results-merged.json`.
- **Models:** embeddings `nomic-embed-text`, answers `llama3.2:3b` (Ollama, local, temperature 0).
- **Date:** 13 December 2026.

## How each score is measured

| Score | Meaning |
|---|---|
| **Recall@5** | An expected source URL is among the first 5 retrieved chunks (answerable questions only). |
| **Correct** | Rule-based grading, no LLM judge. The answer is not a refusal, and it contains **every** key fact listed in `mustInclude` (any accepted spelling; "121,970" = "121970"). For unanswerable questions: correct = the system refused. |
| **Refused** | The answer is "I don't know". |

## Results per category

| Category | Questions | Recall@5 (section) | Correct (section) | Recall@5 (merged) | Correct (merged) |
|---|---|---|---|---|---|
| Single fact | 10 | 100% | 100% | 100% | 100% |
| Multi-source | 6 | 100% | 100% | 100% | 100% |
| Multi-hop | 8 | 100% | 88% (7/8) | 100% | 88% (7/8) |
| Listing | 2 | 100% | 50% (1/2) | 100% | 50% (1/2) |
| Unanswerable | 4 | – | 75% (3/4 refused) | – | 75% (3/4 refused) |
| **All** | **30** | **100%** | **90% (27/30)** | **100%** | **90% (27/30)** |

- Answerable questions wrongly refused: **0/26** in both modes.
- Multi-source answers citing two different sites: **6/6** in both modes.

## Chunking comparison: "section" vs "merged"

| | section (one chunk per heading, max ~1,000 chars) | merged (neighbouring sections glued, max ~1,500 chars) |
|---|---|---|
| Active chunks | 3,364 | 1,493 |
| Correct answers | 27/30 | 27/30 |
| Expected page ranked **1st** | 23/26 | 22/26 |
| Average rank of the first expected page | 1.23 | 1.27 |
| MRR (mean of 1/rank) | 0.931 | 0.912 |
| Average time per question | 3.3 s | 2.5 s |

**Conclusion:** both settings give the same correctness on these 30 questions. "section" ranks the right
page first slightly more often (more precise chunks), "merged" needs 56% fewer chunks (fewer embeddings)
and answers a bit faster (shorter prompts). I keep **section** as the default, because retrieval
precision matters most for citations, and the corpus is small enough that the extra chunks cost nothing ($0, local).

## The 3 failures (same questions in both modes)

1. **H02 (multi-hop):** *"Standard Ebooks has a book in which the union of two young lovers is threatened by a
   scheming monk. What is that book's call number on The Online Books Page?"*
   Retrieval was right (both pages in the top 5), but the answer was wrong:
   section mode answered *"The Monk … PQ2163"*, merged mode *"The Italian … PR4494 .M3"*.
   **Cause:** the small 3B model must first identify the book from a description, then read a field from
   another source. It took the call number from the wrong source. A larger model, or a structured lookup
   (Track 2 tables: book → call number), would fix it.
2. **L01 (listing):** *"List the books by Agatha Christie on The Online Books Page."*
   The answer mixed sites: it listed Standard Ebooks-only titles (*The Mysterious Affair at Styles*,
   *The Seven Dials Mystery*) as Online Books titles, and missed *The Man in the Brown Suit*.
   **Cause:** a listing needs **all** matching pages, but only 8 chunks (max 2 per page) are given to the
   model, and Standard Ebooks has 7 Christie books competing for those places. Filtering by site
   (`site: onlinebooks`) or answering listings from the Track 2 tables fixes it.
3. **U03 (unanswerable):** *"How many pages does Walden have on Standard Ebooks?"*
   Instead of refusing, it answered with a related fact (*"106,677 words [1]"*) and only then said the page
   count is not stated. Our rule counts it as not refused.
   **Cause:** a close but different fact (word count) is in the sources, and the model prefers giving
   something over refusing.

## Hand check of the grader (all 30 answers, section mode)

The grading is rule-based (key facts), not an LLM judge. All 30 answers of the section run were read by hand.
**The hand verdict agrees with the rules on 27/30 answers (90%).** The rules were too generous on 3 answers:

| Question | Rule | By hand | Why |
|---|---|---|---|
| M03 (multi-source, The Lodger) | correct | **wrong** | Says Standard Ebooks also lists the Jack the Ripper subjects and "both sources list the same subjects"; Standard Ebooks only gives Fiction, Mystery. |
| H05 (multi-hop, Hume) | correct | **wrong** | Asks for the *other books* by Hume; only one of the two is named. The rule accepted either title. |
| H07 (multi-hop, The Odyssey) | correct | **wrong** | "Odysseus" is taken from a different Online Books record ("1000 Mythological Characters…"), not from The Odyssey's record. |

The rules never marked a good answer as wrong. Several correct answers add noise (H03 adds an unrelated
sentence about H. G. Wells; S07 adds "Music-Hall [2]. I don't know."), but their main facts are right
and cited, so they stay correct.

**Hand-checked correctness (section mode):**

| Category | Correct by hand |
|---|---|
| Single fact | 10/10 (100%) |
| Multi-source | 5/6 (83%) |
| Multi-hop | 5/8 (63%) |
| Listing | 1/2 (50%) |
| Unanswerable (refused) | 3/4 (75%) |
| **All** | **24/30 (80%)** |

**What this shows:** single facts and two-site questions work well; the weak spots are questions where the
small model must **combine** facts (multi-hop), **collect** many pages (listing), or **resist** a close
but different fact (unanswerable). Those are exactly the cases where structured data (the Track 2 tables)
or a bigger model would help.
