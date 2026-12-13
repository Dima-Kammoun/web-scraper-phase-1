// Extra crawl so two sites share the same books (needed for Phase 2 "multi-source" questions).
//   npm run crawl-authors                    -> at most 400 pages (default)
//   npm run crawl-authors -- --max-pages 50  -> a shorter test
//
// For each author we already have from Standard Ebooks:
//   1. search that author on The Online Books Page (1 page)
//   2. keep only the results whose title is ALSO one of that author's Standard Ebooks books
//   3. save those book pages with the normal Phase 1 crawler (cleaning, versions, links)
// Polite: robots.txt is checked and we wait 5 seconds between pages (the site's Crawl-delay).
// Press Ctrl+C once to stop safely. Running it again skips the books already saved.
const cheerio = require('cheerio');
const pool = require('../src/db');
const { closeQueue } = require('../src/queue');
const config = require('../src/config');
const { fetchPage } = require('../src/fetcher');
const { fetchWithRetry } = require('../src/retry');
const { RobotsChecker } = require('../src/robots');
const { RateLimiter } = require('../src/rateLimiter');
const { processUrl, enqueue, recordFailure } = require('../src/crawler');
const { normalizeUrl } = require('../src/url');
const { normalizeTitle, surname, simplify } = require('../src/normalize');

const SEARCH_URL = 'https://onlinebooks.library.upenn.edu/webbin/book/search';
const MAX_BOOKS_PER_AUTHOR = 3; // so a few famous authors don't use up all the pages

const robots = new RobotsChecker();
const limiter = new RateLimiter({ defaultDelayMs: config.requestDelayMs });

let stopping = false;
process.on('SIGINT', () => {
  if (stopping) process.exit(1); // second Ctrl+C: quit immediately
  stopping = true;
  console.log('\nStopping after the current page... (Ctrl+C again to force)');
});

// Downloads one page politely: robots.txt check, wait for the site's delay, retries.
async function politeFetch(url) {
  if (!(await robots.isAllowed(url))) throw new Error('blocked by robots.txt');
  const crawlDelayMs = (await robots.crawlDelaySeconds(url)) * 1000;
  await limiter.wait(url, Math.max(config.requestDelayMs, crawlDelayMs));
  return fetchWithRetry(url, fetchPage, { maxAttempts: config.maxAttempts, baseDelayMs: config.retryBaseDelayMs });
}

// All Standard Ebooks authors with their book titles, authors with the most books first.
async function loadAuthors() {
  const { rows } = await pool.query(
    `SELECT trim(a) AS author, array_agg(d.title) AS titles
     FROM documents d, unnest(string_to_array(d.fields->>'author', ';')) AS a
     WHERE d.site = 'standardebooks' AND NOT d.removed
     GROUP BY trim(a)
     ORDER BY count(*) DESC, trim(a)`
  );
  return rows;
}

// Reads a search result page and returns the books on it: { url, title, authorText }.
// Each result looks like: [Info] Radcliffe, Ann, 1764-1823: <cite>The Italian</cite> ...
function parseSearchResults(html, pageUrl) {
  const $ = cheerio.load(html);
  const results = [];
  $('li').each((_, li) => {
    const infoLink = $(li).children('a').first();
    const href = infoLink.attr('href') || '';
    if (!/lookupid\?key=olbp\d+$/.test(href)) return; // only real book records
    const cite = $(li).find('cite').first().text();
    // The text before the first ":" is the author ("Radcliffe, Ann, 1764-1823").
    const authorText = $(li).clone().children('ul').remove().end().text().split(':')[0];
    results.push({ url: normalizeUrl(href, pageUrl), title: cite, authorText });
  });
  return results;
}

async function main() {
  const maxPagesArg = process.argv.indexOf('--max-pages');
  const maxPages = maxPagesArg > 0 ? Number(process.argv[maxPagesArg + 1]) : 400;
  let pagesUsed = 0;
  let saved = 0;

  // A crawl row, so these pages are counted like any other crawl (max depth 1 = no following links).
  const {
    rows: [crawl],
  } = await pool.query(
    `INSERT INTO crawls (mode, sites, max_pages, max_depth) VALUES ('full', ARRAY['onlinebooks'], $1, 1) RETURNING *`,
    [maxPages]
  );
  console.log(`Author crawl #${crawl.id}: at most ${maxPages} pages, 5 seconds apart`);

  const authors = await loadAuthors();
  for (const { author, titles } of authors) {
    if (stopping || pagesUsed >= maxPages) break;

    // 1. Search the author. We keep words of 2+ letters: "Jane Austen" -> "Jane Austen", "H. G. Wells" -> "Wells".
    const words = author.replace(/\./g, ' ').split(/\s+/).filter((w) => w.length >= 2).join(' ');
    const searchUrl = `${SEARCH_URL}?author=${encodeURIComponent(words)}&amode=words&title=&tmode=words`;
    let results;
    try {
      pagesUsed++;
      const res = await politeFetch(searchUrl);
      results = parseSearchResults(res.html, searchUrl);
    } catch (err) {
      console.log(`[${author}] search failed: ${err.message}`);
      continue;
    }

    // 2. Keep results by the same author (same surname) whose title is one of our Standard Ebooks titles.
    const wanted = new Set(titles.map(normalizeTitle));
    const family = surname(author);
    const picked = new Map(); // one Online Books record per title
    for (const r of results) {
      const t = normalizeTitle(r.title);
      if (wanted.has(t) && simplify(r.authorText).includes(family) && !picked.has(t)) picked.set(t, r);
    }
    const books = [...picked.values()].slice(0, MAX_BOOKS_PER_AUTHOR);
    console.log(`[${author}] ${results.length} results, ${books.length} on both sites`);

    // 3. Save each matching book page with the normal crawler (skip the ones we already have).
    for (const book of books) {
      if (stopping || pagesUsed >= maxPages) break;
      const { rowCount } = await pool.query(`SELECT 1 FROM documents WHERE url = $1`, [book.url]);
      if (rowCount > 0) {
        console.log(`   already saved: ${book.title}`);
        continue;
      }
      await enqueue(pool, crawl.id, 'onlinebooks', [{ url: book.url, depth: 1 }]);
      const {
        rows: [page],
      } = await pool.query(`SELECT * FROM pages WHERE url = $1`, [book.url]);
      pagesUsed++;
      try {
        const result = await processUrl(page, crawl, console.log);
        if (result.outcome === 'new' || result.outcome === 'changed') saved++;
        console.log(`   ${result.outcome}: ${book.title} (${pagesUsed}/${maxPages} pages)`);
      } catch (err) {
        await recordFailure(page, crawl, err); // goes to failed_urls, like in Phase 1
        console.log(`   FAILED: ${book.title} (${err.message})`);
      }
    }
  }

  // Always "finished", so a later "npm run crawl" does not try to resume this special crawl.
  await pool.query(`UPDATE crawls SET status = 'finished', finished_at = now() WHERE id = $1`, [crawl.id]);
  console.log(`\nDone: ${pagesUsed} pages visited, ${saved} new Online Books pages saved.`);
  console.log('See the books that are on both sites with: npm run overlap');
  await closeQueue(); // the crawler may have added re-indexing tasks
  await pool.end();
}

main().catch(async (err) => {
  console.error('Author crawl failed:', err.message);
  await closeQueue(); // the crawler may have added re-indexing tasks
  await pool.end();
  process.exit(1);
});
