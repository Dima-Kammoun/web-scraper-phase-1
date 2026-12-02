// The API: a list of "requests we understand" and what we answer to each.
// Every route except /health and /auth/login needs a login ticket (see auth.js).
const express = require('express');
const swaggerUi = require('swagger-ui-express');
const pool = require('./db');
const config = require('./config');
const { login, requireRole } = require('./auth');
const { launchCrawl, runningCrawlId } = require('./crawlManager');
const { SITES, DEFAULT_SITES } = require('./sites');
const openapi = require('./openapi');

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

  // ----- public -----

  app.get('/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', database: 'ok', runningCrawl: runningCrawlId() });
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
    res.json({ ...crawl, isRunning: runningCrawlId() === id, progress, errors: { failed, rejected } });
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
    res.json({ ...doc, tables });
  });

  // Every version of a document, newest first.
  app.get('/documents/:id/versions', viewer, async (req, res) => {
    const id = intParam(req.params.id, 'id');
    const {
      rows: [doc],
    } = await pool.query(`SELECT id, url, title, version FROM documents WHERE id = $1`, [id]);
    if (!doc) throw httpError(404, 'Document not found');
    const { rows } = await pool.query(
      `SELECT version, title, blocks, fields, content_hash, crawled_at
       FROM document_versions WHERE document_id = $1 ORDER BY version DESC`,
      [id]
    );
    res.json({ document: doc, versions: rows });
  });

  // ----- search -----

  // Full-text search with the search index, e.g. /search?q=time machine&site=demo
  // Matching words come back wrapped in <mark>...</mark> in the snippet.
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
      `SELECT id, url, site, title, version,
              ts_rank(search_vector, query) AS rank,
              ts_headline('english', body_text, query,
                'StartSel=<mark>, StopSel=</mark>, MaxFragments=2, MaxWords=30, MinWords=10, FragmentDelimiter=" … "') AS snippet
       FROM documents, websearch_to_tsquery('english', $1) AS query
       WHERE search_vector @@ query AND ($2::text IS NULL OR site = $2) AND NOT removed
       ORDER BY rank DESC, id
       LIMIT $3 OFFSET $4`,
      [q, site, pageSize, offset]
    );
    res.json({ q, site, total, page, pageSize, items: rows });
  });

  // ----- failed URLs -----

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
    res.json({ total, page, pageSize, items: rows });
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
