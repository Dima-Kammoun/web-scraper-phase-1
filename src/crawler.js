// The crawler: a to-do list robot.
// The to-do list (the "frontier") lives in the `pages` table, so a crash never loses it.
//
//   page status:  queued  -> waiting on the to-do list
//                 done    -> visited
//                 failed  -> kept failing after all retries
//                 blocked -> robots.txt says no
const pool = require('./db');
const config = require('./config');
const { fetchPage } = require('./fetcher');
const { RobotsChecker } = require('./robots');
const { RateLimiter } = require('./rateLimiter');
const { extractLinks } = require('./links');
const { SITES, DEFAULT_SITES, siteForUrl, shouldFollow, isListingUrl, isDocumentUrl } = require('./sites');
const { normalizeUrl } = require('./url');
const { fetchWithRetry } = require('./retry');
const { cleanHtml, contentHash } = require('./cleaner');
const { validateDocument } = require('./validate');
const { saveDocument, markRemoved } = require('./storage');
const { addJob } = require('./queue');

const robots = new RobotsChecker();
const limiter = new RateLimiter({ defaultDelayMs: config.requestDelayMs });

// ---------- Starting a crawl ----------

async function startCrawl({
  mode = 'full',
  sites = DEFAULT_SITES,
  maxPages = config.maxPages,
  maxDepth = config.maxDepth,
} = {}) {
  for (const name of sites) if (!SITES[name]) throw new Error(`Unknown site: ${name}`);

  const {
    rows: [crawl],
  } = await pool.query(
    `INSERT INTO crawls (mode, sites, max_pages, max_depth) VALUES ($1, $2, $3, $4) RETURNING *`,
    [mode, sites, maxPages, maxDepth]
  );

  for (const name of sites) {
    if (mode === 'incremental') {
      // Re-visit every page we already know for this site.
      await pool.query(
        `UPDATE pages SET status = 'queued', crawl_id = $1 WHERE site = $2 AND status <> 'blocked'`,
        [crawl.id, name]
      );
    }
    const startUrls = SITES[name].startUrls.map((u) => normalizeUrl(u));
    await enqueue(pool, crawl.id, name, startUrls.map((url) => ({ url, depth: 0 })));
  }
  return crawl;
}

// Add URLs to the to-do list. Safe to repeat: a URL already queued or visited
// in THIS crawl is left alone (the UNIQUE url column is our "seen" set).
// A page blocked in an EARLIER crawl gets another chance: robots.txt may have changed
// (or could not be read last time), and it is checked again before any fetch.
async function enqueue(db, crawlId, site, items) {
  const unique = [...new Map(items.map((i) => [i.url, i])).values()];
  if (unique.length === 0) return 0;
  const { rowCount } = await db.query(
    `INSERT INTO pages (url, site, depth, crawl_id)
     SELECT u, $2, d, $1 FROM unnest($3::text[], $4::int[]) AS t(u, d)
     ON CONFLICT (url) DO UPDATE
       SET status = 'queued', crawl_id = EXCLUDED.crawl_id, depth = EXCLUDED.depth
       WHERE pages.crawl_id IS DISTINCT FROM EXCLUDED.crawl_id`,
    [crawlId, site, unique.map((i) => i.url), unique.map((i) => i.depth)]
  );
  return rowCount;
}

// ---------- Processing one URL ----------

// Fetch one page, store it, and queue the new links found on it.
// Everything is saved in ONE database transaction: either all of it is saved, or
// none of it (if we crash halfway). Running it twice gives the same result.
async function processUrl(page, crawl, log = console.log) {
  const { url } = page;

  if (!(await robots.isAllowed(url))) {
    await pool.query(`UPDATE pages SET status = 'blocked' WHERE id = $1`, [page.id]);
    return { outcome: 'blocked', newLinks: 0 };
  }

  const crawlDelayMs = (await robots.crawlDelaySeconds(url)) * 1000;
  await limiter.wait(url, Math.max(config.requestDelayMs, crawlDelayMs));
  // Try up to N times; throws FetchFailedError if every try fails.
  const res = await fetchWithRetry(url, fetchPage, {
    maxAttempts: config.maxAttempts,
    baseDelayMs: config.retryBaseDelayMs,
    onRetry: ({ attempt, error, waitMs }) =>
      log(`[${page.site}] try ${attempt} failed (${error}) ${url} -> retrying in ${waitMs / 1000}s`),
  });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const removed = res.status === 404 || res.status === 410; // page disappeared
    await client.query(
      `UPDATE pages SET status = 'done', http_status = $2, raw_html = $3, fetched_at = now(), removed = $4
       WHERE id = $1`,
      [page.id, res.status, res.html, removed]
    );
    // It worked this time, so it is no longer a failed URL.
    await client.query(`DELETE FROM failed_urls WHERE url = $1`, [url]);

    let newLinks = 0;
    let outcome = removed ? 'removed' : 'done';
    if (removed) await markRemoved(client, page.id);
    let changedDocumentId = null; // a page whose pieces must be cut again (Phase 2)

    if (res.status >= 200 && res.status < 300 && res.contentType.includes('html')) {
      const links = extractLinks(res.html, url);

      // Store every link on the page (source page, target URL, link text).
      await client.query(`DELETE FROM links WHERE source_page_id = $1`, [page.id]);
      await client.query(
        `INSERT INTO links (source_page_id, target_url, link_text)
         SELECT $1, u, t FROM unnest($2::text[], $3::text[]) AS x(u, t)
         ON CONFLICT DO NOTHING`,
        [page.id, links.map((l) => l.url), links.map((l) => l.text)]
      );

      // Queue the links worth following: same site, a book or list page, not too deep.
      const toQueue = [];
      const maxDocs = SITES[page.site].maxDocsPerListing ?? Infinity;
      let docsTaken = 0;
      for (const link of links) {
        const site = siteForUrl(link.url);
        if (!site || site.name !== page.site || !shouldFollow(link.url)) continue;
        if (isDocumentUrl(link.url) && isListingUrl(url) && docsTaken++ >= maxDocs) continue;
        // "Next list page" is a sibling of the current list page, not one level deeper.
        const depth = isListingUrl(url) && isListingUrl(link.url) ? page.depth : page.depth + 1;
        if (depth <= crawl.max_depth) toQueue.push({ url: link.url, depth });
      }
      newLinks = await enqueue(client, crawl.id, page.site, toQueue);

      // Book pages: clean -> check -> save (a new version only if the content changed).
      if (isDocumentUrl(url)) {
        const stored = await storeDocument(client, page, res.html, log);
        outcome = stored.change;
        if (outcome === 'new' || outcome === 'changed') changedDocumentId = stored.documentId;
      }
    }

    await client.query(
      `UPDATE crawls SET pages_fetched = pages_fetched + 1,
         pages_changed   = pages_changed   + $2,
         pages_unchanged = pages_unchanged + $3,
         pages_rejected  = pages_rejected  + $4
       WHERE id = $1`,
      [crawl.id, +(outcome === 'new' || outcome === 'changed'), +(outcome === 'unchanged'), +(outcome === 'rejected')]
    );
    if (removed) {
      // The page disappeared: its pieces must be switched off too.
      const { rows } = await client.query(`SELECT id FROM documents WHERE page_id = $1`, [page.id]);
      if (rows[0]) changedDocumentId = rows[0].id;
    }
    await client.query('COMMIT');

    // Phase 2: a new, changed or removed page -> ask the worker to cut ONLY this page again
    // (old pieces are switched off, new pieces get their fingerprints). Done after COMMIT,
    // so the worker sees the new version. A queue problem must never stop the crawl.
    if (changedDocumentId) {
      try {
        await addJob('chunk-document', { documentId: changedDocumentId });
      } catch (err) {
        log(`[${page.site}] could not queue re-indexing for document ${changedDocumentId}: ${err.message}`);
      }
    }
    return { outcome, status: res.status, newLinks };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Cleans one book page, checks it, and saves it.
// Returns { change: 'new' | 'changed' | 'unchanged' | 'rejected', documentId }.
async function storeDocument(client, page, html, log) {
  const cleaned = cleanHtml(html, page.site, page.url);
  const doc = {
    url: page.url,
    site: page.site,
    ...cleaned,
    contentHash: contentHash(cleaned),
    crawledAt: new Date(),
  };
  const check = validateDocument(doc);
  if (!check.ok) {
    log(`[${page.site}] REJECTED ${page.url}: ${check.reason}`);
    await client.query(`UPDATE pages SET reject_reason = $2 WHERE id = $1`, [page.id, check.reason]);
    return { change: 'rejected' };
  }
  await client.query(`UPDATE pages SET reject_reason = NULL, content_hash = $2 WHERE id = $1`, [page.id, doc.contentHash]);
  const { change, documentId } = await saveDocument(client, page.id, doc);
  return { change, documentId };
}

// ---------- Running a crawl ----------

// Works through the to-do list of one site until it is empty or the page limit is reached.
async function crawlSite(crawl, site, shouldStop, log) {
  while (!shouldStop()) {
    const {
      rows: [{ count }],
    } = await pool.query(
      `SELECT count(*)::int AS count FROM pages WHERE crawl_id = $1 AND site = $2 AND status <> 'queued'`,
      [crawl.id, site]
    );
    if (count >= crawl.max_pages) break; // page-count limit

    // Book pages (deeper) first, then the next list page.
    const { rows } = await pool.query(
      `SELECT * FROM pages WHERE crawl_id = $1 AND site = $2 AND status = 'queued'
       ORDER BY depth DESC, id LIMIT 1`,
      [crawl.id, site]
    );
    if (rows.length === 0) break; // to-do list empty
    const page = rows[0];

    try {
      const result = await processUrl(page, crawl, log);
      log(`[${site}] ${count + 1}/${crawl.max_pages} ${result.outcome} ${result.status ?? ''} ${page.url} (+${result.newLinks} new)`);
    } catch (err) {
      // All tries failed: write it down in failed_urls, then carry on with the next page.
      await recordFailure(page, crawl, err);
      log(`[${site}] ${count + 1}/${crawl.max_pages} FAILED after ${err.attempts || 1} tries: ${page.url} (${err.message})`);
    }
  }
}

// Saves a URL that kept failing. Upsert on the URL, so it is never listed twice.
async function recordFailure(page, crawl, err) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO failed_urls (url, site, last_error, attempts, crawl_id, failed_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (url) DO UPDATE
         SET last_error = EXCLUDED.last_error, attempts = EXCLUDED.attempts,
             crawl_id = EXCLUDED.crawl_id, failed_at = now()`,
      [page.url, page.site, err.message, err.attempts || 1, crawl.id]
    );
    await client.query(`UPDATE pages SET status = 'failed' WHERE id = $1`, [page.id]);
    await client.query(`UPDATE crawls SET errors = errors + 1 WHERE id = $1`, [crawl.id]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Runs (or resumes) a crawl. All sites run side by side; each site has its own speed limit.
async function runCrawl(crawlId, { shouldStop = () => false, log = console.log } = {}) {
  const {
    rows: [crawl],
  } = await pool.query(`UPDATE crawls SET status = 'running' WHERE id = $1 RETURNING *`, [crawlId]);
  if (!crawl) throw new Error(`Crawl ${crawlId} not found`);

  await Promise.all(crawl.sites.map((site) => crawlSite(crawl, site, shouldStop, log)));

  const finalStatus = shouldStop() ? 'stopped' : 'finished';
  await pool.query(
    `UPDATE crawls SET status = $2, finished_at = CASE WHEN $2 = 'finished' THEN now() END WHERE id = $1`,
    [crawlId, finalStatus]
  );
  return finalStatus;
}

// The most recent crawl that did not finish (stopped with Ctrl+C, or crashed).
async function findUnfinishedCrawl() {
  const { rows } = await pool.query(
    `SELECT * FROM crawls WHERE status IN ('running', 'stopped') ORDER BY id DESC LIMIT 1`
  );
  return rows[0] || null;
}

// Tries ONE failed page again, right now (the admin "Retry" button).
// Success -> the page is saved and removed from failed_urls (processUrl does that).
// Failure -> failed_urls gets the new error and attempt count.
async function retryFailedPage(url, log = console.log) {
  const {
    rows: [page],
  } = await pool.query(`SELECT * FROM pages WHERE url = $1`, [url]);
  if (!page) throw new Error(`No page with URL ${url}`);
  const {
    rows: [crawl],
  } = await pool.query(`SELECT * FROM crawls WHERE id = $1`, [page.crawl_id]);
  // The retry is counted in the crawl where the page first failed.
  const crawlInfo = crawl || { id: null, max_depth: config.maxDepth };
  try {
    const result = await processUrl(page, crawlInfo, log);
    log(`[${page.site}] retry OK: ${url} (${result.outcome})`);
    return { ok: true, outcome: result.outcome };
  } catch (err) {
    await recordFailure(page, crawlInfo, err);
    log(`[${page.site}] retry FAILED after ${err.attempts || 1} tries: ${url} (${err.message})`);
    return { ok: false, error: err.message };
  }
}

module.exports = { startCrawl, runCrawl, processUrl, findUnfinishedCrawl, enqueue, retryFailedPage, recordFailure };
