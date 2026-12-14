# Phase 2 video plan (max 10 minutes)

The assignment asks the video to show: a **single-fact**, a **multi-source** and a **multi-hop** question with working
citations, an **unanswerable** question refused, a **changed page updating the answer**, the **entity browser**, and the
**evaluation results**. The questions below all passed the evaluation (checked by hand), so they are safe to use.

## Before recording (10 minutes)

Open 5 PowerShell windows in the project folder:

| Window | Command | Leave it running |
|---|---|---|
| 1 | `cd C:\qdrant; .\qdrant.exe` | Qdrant (vectors) |
| 2 | `npm.cmd run worker` | does all AI jobs |
| 3 | `npm.cmd run demo-server` | the local demo site (for the changed page) |
| 4 | `npm.cmd start` | API + website on http://localhost:3000 |
| 5 | for commands during the video | |

Ollama must be running: open http://localhost:11434, it should say "Ollama is running" (if not, start the Ollama app).

**Warm up the AI** (the first answer is slow because the model loads): in the website, ask any question once and wait.
Log in as the **viewer** in the browser. Make the browser zoom 110–125 % so the text is readable on video.
Check the demo price: open `demo-site/books/the-time-machine.html` and note the paperback price (the video changes it).

## The script

| Time | Show | Say (short) |
|---|---|---|
| 0:00–0:40 | Title slide or README top | "Phase 2: questions answered from my 3 book sites with citations, and Track 2: the pages turned into clean tables of books and authors." |
| 0:40–1:40 | Report page with Figure 3 (architecture) | "The crawler and the API only add jobs. A worker does all model work: chunking, embeddings with nomic-embed-text, answers with llama3.2, extraction. Vectors in Qdrant, everything else in PostgreSQL. All local, cost $0." |
| 1:40–2:30 | Website → **Ask**: *What is the price of A Light in the Attic on Books to Scrape?* | Single fact. Click **[1]** → the Books to Scrape page opens, same price. "Every claim has a number that opens the source page." |
| 2:30–3:30 | **Ask**: *What is the price of The Picture of Dorian Gray on Books to Scrape, and how many words does the Standard Ebooks edition have?* | Multi-source: two sources from **two different sites**, each with its snippet. |
| 3:30–4:30 | **Ask**: *Who wrote The Murder at the Vicarage, and in which years was that author born and did she die according to The Online Books Page?* | Multi-hop: first find the author (Standard Ebooks), then her years (Online Books Page). |
| 4:30–5:10 | **Ask**: *What is the ISBN of the Standard Ebooks edition of Pride and Prejudice?* | "Not in our books": the sources don't contain it, so it refuses instead of guessing. |
| 5:10–7:00 | **Changed page.** 1) Ask: *What is the price of the paperback of The Time Machine?* and choose the **Demo site** branch → old price. 2) Edit `demo-site/books/the-time-machine.html`, change the paperback price, save. 3) Window 5: `npm.cmd run crawl -- --new --mode incremental --sites demo` → "changed … the-time-machine.html". 4) Window 2 shows `chunk-document … older pieces switched off`. 5) Ask again → **new price**. | "Only this page is re-chunked and re-embedded; its old chunks are switched off in PostgreSQL and Qdrant, so the answer follows the page." |
| 7:00–8:30 | Website → **Records** | Books tab: tick *Only books on 2+ sites*, click **Words** to sort. Open *Sanine*: 2 pages merged into one record, one author with two spellings, each fact with its source link. Click the author: "Mikhail Artsybashev" and "M. Artsybashev" are one person (alias). Subjects tab → kind **Period** → *Victorian-era*, marked **AI**: read by the AI from the description, with the sentence as proof. |
| 8:30–9:30 | `eval/RESULTS.md` (or run `npm.cmd run eval -- --mode section`, about 2 minutes, before recording) and `eval/merge-check.md` | "30 checked questions: Recall@5 100 %, 27/30 correct by the rules, 24/30 by my hand check; the failures are multi-hop, listing and one refusal, explained in the report. Merge check: 20 of 20 merges correct." |
| 9:30–10:00 | Swagger `/docs` → **Entities** | "The same data is in the API: `/entities/books` with filters, sorting and pages, and `/entities/books/:id` with sources." End. |

## After recording

- Put the price in `demo-site/books/the-time-machine.html` back as it was (`git checkout demo-site/books/the-time-machine.html`)
  and run the incremental demo crawl again, so the data matches the repository.
- Upload the video and put its link in the README and in the hand-in.
