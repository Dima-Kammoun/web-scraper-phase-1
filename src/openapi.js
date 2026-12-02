// The API's instruction manual in the OpenAPI 3 format.
// Swagger UI turns it into a web page at http://localhost:3000/docs where every request can be tried.

const id = (name = 'id') => ({ name, in: 'path', required: true, schema: { type: 'integer', minimum: 1 } });
const query = (name, description, schema = { type: 'string' }) => ({ name, in: 'query', required: false, description, schema });
const paging = [
  query('page', 'Page number (starts at 1)', { type: 'integer', default: 1, minimum: 1 }),
  query('pageSize', 'Items per page (max 100)', { type: 'integer', default: 20, minimum: 1, maximum: 100 }),
];
const siteFilter = query('site', 'Only this site', { type: 'string', enum: ['standardebooks', 'onlinebooks', 'books', 'demo'] });
const json = (schema, description = 'OK') => ({ description, content: { 'application/json': { schema } } });
const errors = {
  400: { description: 'Bad input' },
  401: { description: 'Not logged in (missing or invalid token)' },
  403: { description: 'Logged in, but your role is not allowed' },
  404: { description: 'Not found' },
};
const viewerOnly = { security: [{ bearerAuth: [] }] };
const adminOnly = { security: [{ bearerAuth: [] }] };

const Block = {
  oneOf: [
    { type: 'object', properties: { type: { const: 'heading' }, level: { type: 'integer' }, text: { type: 'string' } } },
    { type: 'object', properties: { type: { const: 'paragraph' }, text: { type: 'string' } } },
    { type: 'object', properties: { type: { const: 'list' }, ordered: { type: 'boolean' }, items: { type: 'array', items: { type: 'string' } } } },
    {
      type: 'object',
      properties: {
        type: { const: 'table' },
        headers: { type: 'array', items: { type: 'string' } },
        rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
      },
    },
  ],
};

const DocumentSummary = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    page_id: { type: 'integer' },
    url: { type: 'string' },
    site: { type: 'string' },
    title: { type: 'string' },
    fields: { type: 'object', description: 'Site-specific fields: price, author, rating, ...' },
    version: { type: 'integer' },
    crawled_at: { type: 'string', format: 'date-time' },
    removed: { type: 'boolean' },
  },
};

const Crawl = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    mode: { type: 'string', enum: ['full', 'incremental'] },
    sites: { type: 'array', items: { type: 'string' } },
    status: { type: 'string', enum: ['running', 'finished', 'stopped', 'failed'] },
    max_pages: { type: 'integer' },
    max_depth: { type: 'integer' },
    pages_fetched: { type: 'integer' },
    pages_changed: { type: 'integer' },
    pages_unchanged: { type: 'integer' },
    pages_rejected: { type: 'integer' },
    errors: { type: 'integer' },
    started_at: { type: 'string', format: 'date-time' },
    finished_at: { type: 'string', format: 'date-time', nullable: true },
  },
};

const list = (itemSchema) => ({
  type: 'object',
  properties: {
    total: { type: 'integer' },
    page: { type: 'integer' },
    pageSize: { type: 'integer' },
    items: { type: 'array', items: itemSchema },
  },
});

module.exports = {
  openapi: '3.0.3',
  info: {
    title: 'Book Scraper API',
    version: '1.0.0',
    description:
      'Cleaned, versioned book data crawled from Standard Ebooks, The Online Books Page and books.toscrape.com.\n\n' +
      '**How to try it:** call `POST /auth/login`, copy the `token`, click **Authorize** (top right) and paste it.\n\n' +
      'Roles: **viewer** = read-only. **admin** = everything a viewer can do + start crawls + see failed URLs.',
  },
  servers: [{ url: '/' }],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: { Block, DocumentSummary, Crawl },
  },
  tags: [
    { name: 'Public' },
    { name: 'Crawls' },
    { name: 'Documents' },
    { name: 'Search' },
    { name: 'Admin' },
  ],
  paths: {
    '/health': {
      get: {
        tags: ['Public'],
        summary: 'Health status (no login needed)',
        responses: { 200: json({ type: 'object', properties: { status: { type: 'string' }, database: { type: 'string' } } }), 503: { description: 'Database is down' } },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Public'],
        summary: 'Log in and get a token',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object', required: ['username', 'password'], properties: { username: { type: 'string' }, password: { type: 'string' } } },
              example: { username: 'viewer', password: 'viewer123' },
            },
          },
        },
        responses: {
          200: json({ type: 'object', properties: { token: { type: 'string' }, user: { type: 'object', properties: { username: { type: 'string' }, role: { type: 'string' } } } } }),
          401: { description: 'Wrong username or password' },
        },
      },
    },
    '/crawls': {
      post: {
        tags: ['Crawls'],
        summary: 'Start a crawl (admin)',
        description: '"full" visits the start pages and follows links. "incremental" re-visits every known page; only pages whose content changed get a new version.',
        ...adminOnly,
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  mode: { type: 'string', enum: ['full', 'incremental'], default: 'full' },
                  sites: { type: 'array', items: { type: 'string', enum: ['standardebooks', 'onlinebooks', 'books', 'demo'] } },
                  maxPages: { type: 'integer', description: 'Page limit per site' },
                  maxDepth: { type: 'integer', description: 'How many clicks from the start page' },
                },
              },
              example: { mode: 'full', sites: ['books'], maxPages: 20 },
            },
          },
        },
        responses: { 202: json({ $ref: '#/components/schemas/Crawl' }, 'Crawl started'), 409: { description: 'Another crawl is still running' }, ...errors },
      },
      get: {
        tags: ['Crawls'],
        summary: 'List recent crawls',
        ...viewerOnly,
        responses: { 200: json({ type: 'object', properties: { runningCrawl: { type: 'integer', nullable: true }, items: { type: 'array', items: { $ref: '#/components/schemas/Crawl' } } } }), ...errors },
      },
    },
    '/crawls/{id}': {
      get: {
        tags: ['Crawls'],
        summary: "A crawl's progress and errors",
        ...viewerOnly,
        parameters: [id()],
        responses: {
          200: json({
            allOf: [
              { $ref: '#/components/schemas/Crawl' },
              {
                type: 'object',
                properties: {
                  isRunning: { type: 'boolean' },
                  progress: { type: 'array', items: { type: 'object', properties: { site: { type: 'string' }, queued: { type: 'integer' }, done: { type: 'integer' }, failed: { type: 'integer' }, blocked: { type: 'integer' } } } },
                  errors: { type: 'object', properties: { failed: { type: 'array', items: { type: 'object' } }, rejected: { type: 'array', items: { type: 'object' } } } },
                },
              },
            ],
          }),
          ...errors,
        },
      },
    },
    '/pages/{id}/raw': {
      get: {
        tags: ['Documents'],
        summary: 'Raw HTML of a page and its fetch details',
        ...viewerOnly,
        parameters: [id()],
        responses: {
          200: json({ type: 'object', properties: { id: { type: 'integer' }, url: { type: 'string' }, http_status: { type: 'integer' }, fetched_at: { type: 'string' }, raw_html: { type: 'string' } } }),
          ...errors,
        },
      },
    },
    '/documents': {
      get: {
        tags: ['Documents'],
        summary: 'Cleaned documents (filterable, paginated)',
        ...viewerOnly,
        parameters: [siteFilter, query('title', 'Part of the title'), query('removed', 'Only removed (true) or only live (false) pages', { type: 'boolean' }), ...paging],
        responses: { 200: json(list({ $ref: '#/components/schemas/DocumentSummary' })), ...errors },
      },
    },
    '/documents/{id}': {
      get: {
        tags: ['Documents'],
        summary: 'One cleaned document with its blocks and tables',
        ...viewerOnly,
        parameters: [id()],
        responses: {
          200: json({
            allOf: [
              { $ref: '#/components/schemas/DocumentSummary' },
              {
                type: 'object',
                properties: {
                  blocks: { type: 'array', items: { $ref: '#/components/schemas/Block' } },
                  content_hash: { type: 'string' },
                  tables: { type: 'array', items: { type: 'object', properties: { table_index: { type: 'integer' }, headers: { type: 'array' }, rows: { type: 'array' } } } },
                },
              },
            ],
          }),
          ...errors,
        },
      },
    },
    '/documents/{id}/versions': {
      get: {
        tags: ['Documents'],
        summary: 'Version history of a document (newest first)',
        ...viewerOnly,
        parameters: [id()],
        responses: { 200: json({ type: 'object', properties: { document: { type: 'object' }, versions: { type: 'array', items: { type: 'object' } } } }), ...errors },
      },
    },
    '/search': {
      get: {
        tags: ['Search'],
        summary: 'Full-text search with highlighted snippets',
        description: 'Uses a PostgreSQL full-text index (GIN on a tsvector), not LIKE. Supports "quoted phrases", OR, and -excluded words. Matches are wrapped in <mark></mark>.',
        ...viewerOnly,
        parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' }, example: 'time machine' }, siteFilter, ...paging],
        responses: {
          200: json(list({ type: 'object', properties: { id: { type: 'integer' }, title: { type: 'string' }, site: { type: 'string' }, url: { type: 'string' }, rank: { type: 'number' }, snippet: { type: 'string' } } })),
          ...errors,
        },
      },
    },
    '/failed': {
      get: {
        tags: ['Admin'],
        summary: 'URLs that kept failing, with their errors (admin)',
        ...adminOnly,
        parameters: paging,
        responses: { 200: json(list({ type: 'object', properties: { url: { type: 'string' }, last_error: { type: 'string' }, attempts: { type: 'integer' } } })), ...errors },
      },
    },
  },
};
