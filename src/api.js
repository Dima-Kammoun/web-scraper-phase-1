// The API: a list of "requests we understand" and what we answer to each.
// Every route except /health and /auth/login needs a login ticket (see auth.js).
const path = require('path');
const express = require('express');
const swaggerUi = require('swagger-ui-express');
const pool = require('./db');
const config = require('./config');
const { login, requireRole } = require('./auth');
const { launchCrawl, runningCrawlId, launchRetry, isRetrying } = require('./crawlManager');
const { SITES, DEFAULT_SITES } = require('./sites');
const openapi = require('./openapi');
const { hybridSearch } = require('./hybridSearch');
const { ask } = require('./ask');
const { listEntities, getEntity } = require('./entities');

const viewer = requireRole('viewer'); // viewers AND admins may pass
const admin = requireRole('admin'); // only admins may pass

// ---------- small helpers ----------

// Reads a whole number from the URL (?page=2 or /documents/5). Bad input -> a 400 error.
function intParam(value, name, { min = 1, max = Infinity, fallback } = {}) {
  if (value === undefined || value === '') {
    if (fallback !== undefined) return fallback;
    throw httpError(400, `${name} is required`);
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw httpError(400, max === Infinity ? `${name} must be a whole number, ${min} or more` : `${name} must be a whole number from ${min} to ${max}`);
  return n;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function siteParam(value) {
  if (value === undefined || value === '') return null;
  if (!SITES[value]) throw httpError(400, `Unknown site "${value}". Sites: ${Object.keys(SITES).join(', ')}`);
  return value;
}

// What changed between two versions: the title, the content blocks, and which fields.
function describeChanges(before, after) {
  const keys = new Set([...Object.keys(before.fields || {}), ...Object.keys(after.fields || {})]);
  const fields = [...keys].filter((k) => JSON.stringify(before.fields?.[k]) !== JSON.stringify(after.fields?.[k]));
  return {
    title: before.title !== after.title,
    content: JSON.stringify(before.blocks) !== JSON.stringify(after.blocks),
    fields,
  };
}

// ?page=1&pageSize=20 -> { page, pageSize, offset }
function paging(query) {
  const page = intParam(query.page, 'page', { fallback: 1 });
  const pageSize = intParam(query.pageSize, 'pageSize', { max: 100, fallback: 20 });
  return { page, pageSize, offset: (page - 1) * pageSize };
}

// ---------- the app ----------

function createApp() {
  const app = express();
  app.use(express.json());

  // The API's instruction manual (Swagger page) at http://localhost:3000/docs
  app.get('/openapi.json', (req, res) => res.json(openapi));
  app.use(
    '/docs',
    swaggerUi.serve,
    swaggerUi.setup(openapi, {
      swaggerOptions: {
        tryItOutEnabled: true, // every box is ready to use, no "Try it out" click needed
        persistAuthorization: true, // the login ticket stays after a page refresh
      },
    })
  );

  // The web page (UI): every file in the public/ folder, e.g. http://localhost:3000/ -> public/index.html
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // ----- public -----

  app.get('/health', async (req, res) => {
    try {
      const crawlId = runningCrawlId();
      // queueLength = pages still waiting in the running crawl's to-do list.
      // activeWorkers = 1 while a crawl runs (one single process for now), else 0.
      const {
        rows: [{ queued }],
      } = await pool.query(`SELECT count(*)::int AS queued FROM pages WHERE crawl_id = $1 AND status = 'queued'`, [crawlId]);
      // Phase 2 services: only needed for Ask and meaning search, so they do not change "status".
      const answers = (url) =>
        fetch(url, { signal: AbortSignal.timeout(1500) })
          .then((r) => (r.ok ? 'ok' : `error ${r.status}`))
          .catch(() => 'not running');
      const [qdrant, ollama] = await Promise.all([answers(config.qdrantUrl), answers(config.ollamaUrl)]);
      res.json({
        status: 'ok',
        database: 'ok',
        qdrant,
        ollama,
        runningCrawl: crawlId,
        activeWorkers: crawlId ? 1 : 0,
        queueLength: crawlId ? queued : 0,
      });
    } catch (err) {
      res.status(503).json({ status: 'error', database: err.message });
    }
  });

  app.post('/auth/login', async (req, res) => {
    const { username, password } = req.body || {};
    const result = await login(username, password);
    if (!result) return res.status(401).json({ error: 'Wrong username or password' });
    res.json(result);
  });

  // ----- sites -----

  // The websites we crawl ("library branches"), with how many books each has.
  app.get('/sites', viewer, async (req, res) => {
    const { rows } = await pool.query(
      `SELECT site, count(*)::int AS documents, count(*) FILTER (WHERE removed)::int AS removed
       FROM documents GROUP BY site`
    );
    const counts = Object.fromEntries(rows.map((r) => [r.site, r]));
    res.json({
      items: Object.values(SITES).map((s) => ({
        name: s.name,
        label: s.label,
        host: s.host,
        demoOnly: Boolean(s.demoOnly),
        documents: counts[s.name]?.documents || 0,
        removed: counts[s.name]?.removed || 0,
      })),
    });
  });

  // ----- crawls -----

  // Start a crawl. Body: { "mode": "full" | "incremental", "sites": ["books"], "maxPages": 50, "maxDepth": 3 }
  app.post('/crawls', admin, async (req, res) => {
    const body = req.body || {};
    const mode = body.mode || 'full';
    if (!['full', 'incremental'].includes(mode)) throw httpError(400, 'mode must be "full" or "incremental"');
    const sites = body.sites === undefined ? DEFAULT_SITES : body.sites;
    if (!Array.isArray(sites) || sites.length === 0) throw httpError(400, 'sites must be a non-empty list');
    sites.forEach(siteParam);
    const crawl = await launchCrawl({
      mode,
      sites,
      maxPages: intParam(body.maxPages, 'maxPages', { max: 5000, fallback: config.maxPages }),
      maxDepth: intParam(body.maxDepth, 'maxDepth', { min: 0, max: 10, fallback: config.maxDepth }),
    });
    res.status(202).json(crawl); // 202 = "accepted, still working on it"
  });

  // All crawls, newest first (for the dashboard).
  app.get('/crawls', viewer, async (req, res) => {
    const { rows } = await pool.query(`SELECT * FROM crawls ORDER BY id DESC LIMIT 50`);
    res.json({ runningCrawl: runningCrawlId(), items: rows });
  });

  // One crawl: its counters, progress per site, and its errors.
  app.get('/crawls/:id', viewer, async (req, res) => {
    const id = intParam(req.params.id, 'id');
    const {
      rows: [crawl],
    } = await pool.query(`SELECT * FROM crawls WHERE id = $1`, [id]);
    if (!crawl) throw httpError(404, 'Crawl not found');

    const { rows: progress } = await pool.query(
      `SELECT site,
              count(*) FILTER (WHERE status = 'queued')::int  AS queued,
              count(*) FILTER (WHERE status = 'done')::int    AS done,
              count(*) FILTER (WHERE status = 'failed')::int  AS failed,
              count(*) FILTER (WHERE status = 'blocked')::int AS blocked
       FROM pages WHERE crawl_id = $1 GROUP BY site ORDER BY site`,
      [id]
    );
    const { rows: failed } = await pool.query(
      `SELECT url, site, last_error, attempts, failed_at FROM failed_urls WHERE crawl_id = $1 ORDER BY failed_at DESC`,
      [id]
    );
    const { rows: rejected } = await pool.query(
      `SELECT id AS page_id, url, site, reject_reason FROM pages WHERE crawl_id = $1 AND reject_reason IS NOT NULL`,
      [id]
    );
    // `errors` stays the NUMBER of errors (as in GET /crawls); the lists are in `error_details`.
    res.json({ ...crawl, isRunning: runningCrawlId() === id, progress, error_details: { failed, rejected } });
  });

  // ----- pages (raw) -----

  app.get('/pages/:id/raw', viewer, async (req, res) => {
    const id = intParam(req.params.id, 'id');
    const {
      rows: [page],
    } = await pool.query(
      `SELECT id, url, site, status, http_status, fetched_at, removed, crawl_id, raw_html FROM pages WHERE id = $1`,
      [id]
    );
    if (!page) throw httpError(404, 'Page not found');
    res.json(page);
  });

  // ----- documents (cleaned) -----

  // List of documents. Filters: ?site=books&title=attic&removed=false   Paging: ?page=2&pageSize=20
  app.get('/documents', viewer, async (req, res) => {
    const { page, pageSize, offset } = paging(req.query);
    const where = [];
    const params = [];
    const site = siteParam(req.query.site);
    if (site) where.push(`site = $${params.push(site)}`);
    if (req.query.title) where.push(`title ILIKE $${params.push(`%${req.query.title}%`)}`);
    if (req.query.removed === 'true' || req.query.removed === 'false') {
      where.push(`removed = $${params.push(req.query.removed === 'true')}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const {
      rows: [{ total }],
    } = await pool.query(`SELECT count(*)::int AS total FROM documents ${whereSql}`, params);
    const { rows } = await pool.query(
      `SELECT id, page_id, url, site, title, fields, version, crawled_at, removed
       FROM documents ${whereSql} ORDER BY id
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offset]
    );
    res.json({ total, page, pageSize, items: rows });
  });

  // One document: cleaned content (blocks), site fields, and its tables as rows/columns.
  app.get('/documents/:id', viewer, async (req, res) => {
    const id = intParam(req.params.id, 'id');
    const {
      rows: [doc],
    } = await pool.query(
      `SELECT id, page_id, url, site, title, blocks, fields, content_hash, version, crawled_at, removed
       FROM documents WHERE id = $1`,
      [id]
    );
    if (!doc) throw httpError(404, 'Document not found');
    const { rows: tables } = await pool.query(
      `SELECT table_index, headers, rows FROM doc_tables WHERE document_id = $1 AND version = $2 ORDER BY table_index`,
      [id, doc.version]
    );
    // Links found on this book's page. document_id is set when the link points to a book we have.
    const { rows: linksOut } = await pool.query(
      `SELECT l.target_url AS url, l.link_text AS text, d.id AS document_id
       FROM links l LEFT JOIN documents d ON d.url = l.target_url
       WHERE l.source_page_id = $1 ORDER BY l.id`,
      [doc.page_id]
    );
    // Our other books whose page links to this book.
    const { rows: linkedFrom } = await pool.query(
      `SELECT DISTINCT ON (d.id) d.id AS document_id, d.title, d.site, l.link_text AS text
       FROM links l JOIN documents d ON d.page_id = l.source_page_id
       WHERE l.target_url = $1 AND d.id <> $2
       ORDER BY d.id LIMIT 100`,
      [doc.url, id]
    );
    res.json({ ...doc, tables, links_out: linksOut, linked_from: linkedFrom });
  });

  // Every version of a document, newest first, each with a summary of what changed.
  // ?include_content=true also returns each version's blocks and fields.
  app.get('/documents/:id/versions', viewer, async (req, res) => {
    const id = intParam(req.params.id, 'id');
    const includeContent = req.query.include_content === 'true';
    const {
      rows: [doc],
    } = await pool.query(`SELECT id, url, title, version FROM documents WHERE id = $1`, [id]);
    if (!doc) throw httpError(404, 'Document not found');
    const { rows } = await pool.query(
      `SELECT version, title, blocks, fields, content_hash, crawled_at
       FROM document_versions WHERE document_id = $1 ORDER BY version`,
      [id]
    );
    const versions = rows.map((v, i) => {
      const previous = rows[i - 1];
      const out = {
        version: v.version,
        title: v.title,
        content_hash: v.content_hash,
        crawled_at: v.crawled_at,
        changes: previous ? describeChanges(previous, v) : null, // null = first edition
      };
      if (includeContent) Object.assign(out, { blocks: v.blocks, fields: v.fields });
      return out;
    });
    res.json({ document: doc, versions: versions.reverse() });
  });

  // ----- search -----

  // Full-text search with the search index, e.g. /search?q=time machine&site=demo
  // Matching words come back wrapped in ⟦ and ⟧ in the snippet. The snippet is plain text:
  // the web page escapes it first, THEN turns ⟦...⟧ into highlights (so page text can never inject HTML).
  app.get('/search', viewer, async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) throw httpError(400, 'q (the search words) is required');
    const site = siteParam(req.query.site);
    const { page, pageSize, offset } = paging(req.query);

    const {
      rows: [{ total }],
    } = await pool.query(
      `SELECT count(*)::int AS total FROM documents
       WHERE search_vector @@ websearch_to_tsquery('english', $1) AND ($2::text IS NULL OR site = $2) AND NOT removed`,
      [q, site]
    );
    const { rows } = await pool.query(
      `SELECT id, url, site, title, fields, version,
              ts_rank(search_vector, query) AS rank,
              ts_headline('english', body_text, query,
                'StartSel=⟦, StopSel=⟧, MaxFragments=2, MaxWords=30, MinWords=10, FragmentDelimiter=" … "') AS snippet
       FROM documents, websearch_to_tsquery('english', $1) AS query
       WHERE search_vector @@ query AND ($2::text IS NULL OR site = $2) AND NOT removed
       ORDER BY rank DESC, id
       LIMIT $3 OFFSET $4`,
      [q, site, pageSize, offset]
    );
    res.json({ q, site, total, page, pageSize, items: rows });
  });

  // Phase 2: word search + meaning search mixed with RRF (see src/hybridSearch.js).
  // The question's fingerprint is made by the worker, so "npm run worker" must be running.
  app.get('/search/hybrid', viewer, async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) throw httpError(400, 'q (the search words) is required');
    const site = siteParam(req.query.site);
    const mode = req.query.mode || 'section';
    if (!['section', 'merged'].includes(mode)) throw httpError(400, 'mode must be "section" or "merged"');
    const limit = intParam(req.query.limit, 'limit', { min: 1, max: 50, fallback: 10 });
    const items = await hybridSearch(q, { site, mode, limit });
    res.json({ q, site, mode, items });
  });

  // Phase 2: answer a question from our pages only, with numbered citations (see src/ask.js).
  // The AI runs on the worker ("npm run worker" must be running); this request waits for it.
  app.post('/ask', viewer, async (req, res) => {
    const question = String((req.body && req.body.question) || '').trim();
    if (!question) throw httpError(400, 'question is required, for example {"question": "Who wrote The Italian?"}');
    if (question.length > 500) throw httpError(400, 'question is too long (max 500 letters)');
    const site = siteParam(req.body.site);
    const mode = req.body.mode || 'section';
    if (!['section', 'merged'].includes(mode)) throw httpError(400, 'mode must be "section" or "merged"');
    const result = await ask(question, { site, mode });
    res.json(result);
  });

  // ----- failed URLs -----

  // Track 2: the clean records (books, authors, subjects) with filters, sorting and pages.
  //   GET /entities/books?author=austen&site=onlinebooks&sort=-words&page=1
  app.get('/entities/:type', viewer, async (req, res) => {
    res.json(await listEntities(req.params.type, req.query));
  });

  // One record with its related records and the pages each fact was read from.
  app.get('/entities/:type/:id', viewer, async (req, res) => {
    const id = intParam(req.params.id, 'id');
    const record = await getEntity(req.params.type, id);
    if (!record) throw httpError(404, `No ${req.params.type.replace(/s$/, '')} with id ${id}`);
    res.json(record);
  });

  app.get('/failed', admin, async (req, res) => {
    const { page, pageSize, offset } = paging(req.query);
    const {
      rows: [{ total }],
    } = await pool.query(`SELECT count(*)::int AS total FROM failed_urls`);
    const { rows } = await pool.query(
      `SELECT id, url, site, last_error, attempts, crawl_id, failed_at FROM failed_urls
       ORDER BY failed_at DESC LIMIT $1 OFFSET $2`,
      [pageSize, offset]
    );
    res.json({ total, page, pageSize, items: rows.map((r) => ({ ...r, retrying: isRetrying(r.url) })) });
  });

  // Try one failed URL again now. It runs in the background: watch GET /failed to see the result
  // (the URL disappears from the list when it works, or shows the new error when it fails again).
  app.post('/failed/:id/retry', admin, async (req, res) => {
    const id = intParam(req.params.id, 'id');
    const {
      rows: [failed],
    } = await pool.query(`SELECT id, url, site FROM failed_urls WHERE id = $1`, [id]);
    if (!failed) throw httpError(404, 'Failed URL not found (maybe it already worked)');
    launchRetry(failed.url);
    res.status(202).json({ ...failed, retrying: true });
  });

  // ----- errors -----

  app.use((req, res) => res.status(404).json({ error: `No such route: ${req.method} ${req.path}` }));

  // Any error thrown above ends up here and becomes a clear JSON answer.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Internal server error' : err.message });
  });

  return app;
}

module.exports = { createApp };
