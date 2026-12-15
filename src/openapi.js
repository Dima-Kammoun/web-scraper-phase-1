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


// ---------- Track 2 entities ----------
const sortParam = (names, fallback) =>
  query('sort', `Sort by: ${names.join(', ')}. Put "-" in front for high to low (e.g. -${names[1]}).`, { type: 'string', default: fallback });
const kindParam = (text) => query('kind', text, { type: 'string', enum: ['subject', 'category', 'place', 'period'] });
const entitySite = query('site', 'Only records found on this site', { type: 'string', enum: ['standardebooks', 'onlinebooks', 'books'] });
const Proof = {
  type: 'object',
  description: 'Where the fact comes from (provenance)',
  properties: {
    documentId: { type: 'integer' },
    version: { type: 'integer' },
    sourceUrl: { type: 'string' },
    supportingText: { type: 'string', example: 'Austen, Jane, 1775-1817' },
    method: { type: 'string', enum: ['selector', 'llm'] },
  },
};
const entityList = (item) => ({
  type: 'object',
  properties: {
    type: { type: 'string' },
    filters: { type: 'object', description: 'The filters that were used' },
    sort: { type: 'string' },
    page: { type: 'integer' },
    pageSize: { type: 'integer' },
    total: { type: 'integer' },
    pages: { type: 'integer' },
    items: { type: 'array', items: item },
  },
});
const ref = { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' } } };

const entityPaths = {
  '/entities/books': {
    get: {
      tags: ['Entities'],
      summary: 'List books (one record per real book, merged across sites)',
      ...viewerOnly,
      parameters: [
        query('q', 'Words in the title', { type: 'string' }),
        query('author', 'Words in an author name (other spellings count too)', { type: 'string' }),
        query('authorId', 'Only books by this author id', { type: 'integer' }),
        query('subject', 'Words in a subject, category, place or period', { type: 'string' }),
        kindParam('Only this kind of subject (with "subject": search only there)'),
        entitySite,
        query('multiSite', 'true = only books found on 2+ sites', { type: 'boolean' }),
        query('minPrice', 'Books to Scrape price, at least', { type: 'number' }),
        query('maxPrice', 'Books to Scrape price, at most', { type: 'number' }),
        query('minRating', 'Books to Scrape stars, at least (1-5)', { type: 'integer', minimum: 1, maximum: 5 }),
        query('minWords', 'Standard Ebooks word count, at least', { type: 'integer' }),
        query('maxWords', 'Standard Ebooks word count, at most', { type: 'integer' }),
        sortParam(['title', 'words', 'price', 'rating', 'sources', 'id'], 'title'),
        ...paging,
      ],
      responses: {
        200: json(
          entityList({
            type: 'object',
            properties: {
              id: { type: 'integer' }, title: { type: 'string' }, authors: { type: 'array', items: ref },
              sites: { type: 'array', items: { type: 'string' } }, sourceCount: { type: 'integer' },
              wordCount: { type: 'integer', nullable: true }, price: { type: 'number', nullable: true }, currency: { type: 'string', nullable: true },
              rating: { type: 'integer', nullable: true }, setting: { type: 'array', items: { type: 'string' }, description: 'Places and periods read by the AI' },
            },
          })
        ),
        ...errors,
      },
    },
  },
  '/entities/authors': {
    get: {
      tags: ['Entities'],
      summary: 'List authors (one record per person, other spellings kept as aliases)',
      ...viewerOnly,
      parameters: [
        query('q', 'Words in the name or an alias', { type: 'string' }),
        entitySite,
        query('bornAfter', 'Born in this year or later', { type: 'integer' }),
        query('bornBefore', 'Born in this year or earlier', { type: 'integer' }),
        query('minBooks', 'At least this many books', { type: 'integer' }),
        sortParam(['name', 'born', 'died', 'books', 'id'], 'name'),
        ...paging,
      ],
      responses: {
        200: json(
          entityList({
            type: 'object',
            properties: {
              id: { type: 'integer' }, name: { type: 'string' }, birthYear: { type: 'integer', nullable: true }, deathYear: { type: 'integer', nullable: true },
              aliases: { type: 'array', items: { type: 'string' } }, bookCount: { type: 'integer' }, sites: { type: 'array', items: { type: 'string' } },
            },
          })
        ),
        ...errors,
      },
    },
  },
  '/entities/subjects': {
    get: {
      tags: ['Entities'],
      summary: 'List subjects, categories, places and periods, with how many books have them',
      ...viewerOnly,
      parameters: [
        query('q', 'Words in the name', { type: 'string' }),
        kindParam('Only this kind'),
        entitySite,
        query('minBooks', 'At least this many books', { type: 'integer' }),
        sortParam(['name', 'books', 'kind'], '-books'),
        ...paging,
      ],
      responses: {
        200: json(
          entityList({
            type: 'object',
            properties: {
              id: { type: 'integer' }, kind: { type: 'string' }, name: { type: 'string' }, bookCount: { type: 'integer' },
              sites: { type: 'array', items: { type: 'string' } }, readByAi: { type: 'boolean' },
            },
          })
        ),
        ...errors,
      },
    },
  },
  '/entities/{type}/{id}': {
    get: {
      tags: ['Entities'],
      summary: 'One record with its related records and source links',
      description:
        'books: authors, subjects and every source page with its typed facts. authors: other spellings and books. subjects: the books that have it. ' +
        'Every related record carries its proof: page id, version, URL, supporting text, and method (selector or llm).',
      ...viewerOnly,
      parameters: [{ name: 'type', in: 'path', required: true, schema: { type: 'string', enum: ['books', 'authors', 'subjects'] }, example: 'books' }, id()],
      responses: {
        200: json({
          type: 'object',
          properties: {
            type: { type: 'string' }, id: { type: 'integer' },
            authors: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, sources: { type: 'array', items: Proof } } } },
            sources: { type: 'array', items: { type: 'object' }, description: 'books only: one entry per page, with its facts' },
          },
        }),
        ...errors,
      },
    },
  },
};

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
    { name: 'Entities', description: 'Track 2: clean records (books, authors, subjects) extracted from the pages, with their sources' },
    { name: 'Admin' },
  ],
  paths: {
    '/health': {
      get: {
        tags: ['Public'],
        summary: 'Health status (no login needed)',
        responses: {
          200: json({
            type: 'object',
            properties: {
              status: { type: 'string' },
              database: { type: 'string' },
              runningCrawl: { type: 'integer', nullable: true },
              qdrant: { type: 'string', example: 'ok', description: '"ok" or "not running" (needed only for Ask and meaning search)' },
              ollama: { type: 'string', example: 'ok', description: '"ok" or "not running" (the AI models, needed only for Phase 2)' },
              activeWorkers: { type: 'integer', description: '1 while a crawl runs (single process), else 0' },
              queueLength: { type: 'integer', description: 'Pages still waiting in the running crawl' },
            },
          }),
          503: { description: 'Database is down' },
        },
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
    '/sites': {
      get: {
        tags: ['Documents'],
        summary: 'The crawled websites, with their number of documents',
        ...viewerOnly,
        responses: {
          200: json({
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    label: { type: 'string' },
                    host: { type: 'string' },
                    demoOnly: { type: 'boolean' },
                    documents: { type: 'integer' },
                    removed: { type: 'integer' },
                  },
                },
              },
            },
          }),
          ...errors,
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
                  error_details: {
                    type: 'object',
                    description: 'The failed URLs and rejected pages of this crawl (`errors` is their count of failures)',
                    properties: { failed: { type: 'array', items: { type: 'object' } }, rejected: { type: 'array', items: { type: 'object' } } },
                  },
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
                  links_out: {
                    type: 'array',
                    description: "Links on this document's page. document_id is set when the target is one of our documents.",
                    items: { type: 'object', properties: { url: { type: 'string' }, text: { type: 'string' }, document_id: { type: 'integer', nullable: true } } },
                  },
                  linked_from: {
                    type: 'array',
                    description: 'Our other documents whose page links to this one',
                    items: { type: 'object', properties: { document_id: { type: 'integer' }, title: { type: 'string' }, site: { type: 'string' }, text: { type: 'string' } } },
                  },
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
        description: 'Each version has `changes` compared to the version before it (null for the first edition). Add include_content=true to also get each version\'s blocks and fields.',
        ...viewerOnly,
        parameters: [id(), query('include_content', 'Also return blocks and fields of every version', { type: 'boolean', default: false })],
        responses: {
          200: json({
            type: 'object',
            properties: {
              document: { type: 'object' },
              versions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    version: { type: 'integer' },
                    title: { type: 'string' },
                    content_hash: { type: 'string' },
                    crawled_at: { type: 'string', format: 'date-time' },
                    changes: {
                      type: 'object',
                      nullable: true,
                      properties: { title: { type: 'boolean' }, content: { type: 'boolean' }, fields: { type: 'array', items: { type: 'string' } } },
                    },
                  },
                },
              },
            },
          }),
          ...errors,
        },
      },
    },
    '/search': {
      get: {
        tags: ['Search'],
        summary: 'Full-text search with highlighted snippets',
        description: 'Uses a PostgreSQL full-text index (GIN on a tsvector), not LIKE. Supports "quoted phrases", OR, and -excluded words. The snippet is plain text with matches wrapped in ⟦ and ⟧: escape it first, then turn the markers into highlights.',
        ...viewerOnly,
        parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' }, example: 'time machine' }, siteFilter, ...paging],
        responses: {
          200: json(list({ type: 'object', properties: { id: { type: 'integer' }, title: { type: 'string' }, site: { type: 'string' }, url: { type: 'string' }, fields: { type: 'object' }, version: { type: 'integer' }, rank: { type: 'number' }, snippet: { type: 'string', example: 'The ⟦Time⟧ ⟦Machine⟧ By H. G. Wells' } } })),
          ...errors,
        },
      },
    },
    '/search/hybrid': {
      get: {
        tags: ['Search'],
        summary: 'Hybrid search: word search + meaning (vector) search, mixed with RRF (Phase 2)',
        description:
          'Searches the chunks (pieces of pages). Word search = PostgreSQL full-text index; meaning search = Qdrant with nomic-embed-text fingerprints. ' +
          'The two lists are merged with reciprocal rank fusion: score = sum of 1/(60 + place). Needs the worker running (npm run worker): it makes the question\'s fingerprint.',
        ...viewerOnly,
        parameters: [
          { name: 'q', in: 'query', required: true, schema: { type: 'string' }, example: 'book about a wicked priest' },
          siteFilter,
          query('mode', 'Which chunking setting to search', { type: 'string', enum: ['section', 'merged'], default: 'section' }),
          query('limit', 'How many results (max 50)', { type: 'integer', default: 10, minimum: 1, maximum: 50 }),
        ],
        responses: {
          200: json({
            type: 'object',
            properties: {
              q: { type: 'string' },
              mode: { type: 'string' },
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    rank: { type: 'integer' }, chunkId: { type: 'integer' }, documentId: { type: 'integer' }, version: { type: 'integer' },
                    site: { type: 'string' }, title: { type: 'string' }, url: { type: 'string' }, headingPath: { type: 'string', example: 'The Italian > Book details' },
                    snippet: { type: 'string' }, rrfScore: { type: 'number' },
                    keywordRank: { type: 'integer', nullable: true }, keywordScore: { type: 'number', nullable: true },
                    vectorRank: { type: 'integer', nullable: true }, vectorScore: { type: 'number', nullable: true },
                  },
                },
              },
            },
          }),
          ...errors,
        },
      },
    },
    '/ask': {
      post: {
        tags: ['Search'],
        summary: 'Ask a question: answer from our pages only, with numbered citations (Phase 2)',
        description:
          'Finds the best chunks with hybrid search (max 8, at most 2 per page), and the worker asks the local LLM (llama3.2:3b) to answer ONLY from them, citing [numbers]. ' +
          'Citations to chunks that were not retrieved are removed. If the sources do not contain the answer (or the answer cites nothing valid), the answer is "I don\'t know". ' +
          'The prompt is in prompts/answer.txt. Needs the worker running (npm run worker).',
        ...viewerOnly,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['question'],
                properties: {
                  question: { type: 'string', example: 'Who wrote The Italian, and what subjects does The Online Books Page list for it?' },
                  site: { type: 'string', enum: ['standardebooks', 'onlinebooks', 'books', 'demo'], description: 'Only use this site (optional)' },
                  mode: { type: 'string', enum: ['section', 'merged'], default: 'section', description: 'Which chunking setting to use' },
                },
              },
            },
          },
        },
        responses: {
          200: json({
            type: 'object',
            properties: {
              question: { type: 'string' },
              answer: { type: 'string', example: 'The Italian was written by Ann Radcliffe [1]. The Online Books Page lists it under Monks -- Italy -- Fiction [2].' },
              refused: { type: 'boolean', description: 'true = "I don\'t know"' },
              citations: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    n: { type: 'integer' }, url: { type: 'string' }, site: { type: 'string' }, title: { type: 'string' }, headingPath: { type: 'string' },
                    snippet: { type: 'string', example: 'Subjects: Abduction -- Italy -- Fiction, Monks -- Italy -- Fiction' }, chunkId: { type: 'integer' }, documentId: { type: 'integer' }, version: { type: 'integer' },
                  },
                },
              },
              removedCitations: { type: 'array', items: { type: 'integer' }, description: 'Citation numbers removed because no such source was given' },
              sources: { type: 'array', description: 'All retrieved chunks, in order', items: { type: 'object' } },
            },
          }),
          ...errors,
        },
      },
    },
    ...entityPaths,
    '/failed': {
      get: {
        tags: ['Admin'],
        summary: 'URLs that kept failing, with their errors (admin)',
        ...adminOnly,
        parameters: paging,
        responses: { 200: json(list({ type: 'object', properties: { id: { type: 'integer' }, url: { type: 'string' }, last_error: { type: 'string' }, attempts: { type: 'integer' }, retrying: { type: 'boolean' } } })), ...errors },
      },
    },
    '/failed/{id}/retry': {
      post: {
        tags: ['Admin'],
        summary: 'Try a failed URL again now (admin)',
        description: 'Runs in the background. When it works the URL leaves the failed list; when it fails again the list shows the new error and attempt count.',
        ...adminOnly,
        parameters: [id()],
        responses: { 202: json({ type: 'object', properties: { id: { type: 'integer' }, url: { type: 'string' }, retrying: { type: 'boolean' } } }, 'Retry started'), 409: { description: 'Already being retried' }, ...errors },
      },
    },
  },
};
