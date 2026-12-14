// Track 2: lists and single records from the 5 clean tables, for the API (GET /entities/...) and the UI.
//   listEntities('books', { q: 'pimpernel', site: 'standardebooks', sort: '-words', page: 1 })
//   getEntity('books', 31) -> the book, its authors, subjects and source pages (with proof)
// Three types: books, authors, subjects (subjects also holds categories, places and periods).
// parseListQuery() checks the filters first (pure function, tested without a database).
const pool = require('./db');
const { SITES } = require('./extract');

const KINDS = ['subject', 'category', 'place', 'period'];

// For each type: the filters it accepts, and the sort orders (name -> SQL column of the list query).
const TYPES = {
  books: {
    filters: {
      q: 'text', // words in the title
      author: 'text', // words in an author's name (or one of their other spellings)
      authorId: 'int',
      subject: 'text', // words in a subject, category, place or period
      kind: 'kind', // only look in this kind of subject
      site: 'site',
      multiSite: 'bool', // only books found on 2+ sites (merged records)
      minPrice: 'number',
      maxPrice: 'number',
      minRating: 'int',
      minWords: 'int',
      maxWords: 'int',
    },
    sorts: { title: 'lower(title)', words: 'word_count', price: 'price', rating: 'rating', sources: 'source_count', id: 'id' },
    defaultSort: 'title',
  },
  authors: {
    filters: { q: 'text', site: 'site', bornAfter: 'int', bornBefore: 'int', minBooks: 'int' },
    sorts: { name: 'lower(name)', born: 'birth_year', died: 'death_year', books: 'book_count', id: 'id' },
    defaultSort: 'name',
  },
  subjects: {
    filters: { q: 'text', kind: 'kind', site: 'site', minBooks: 'int' },
    sorts: { name: 'lower(name)', books: 'book_count', kind: 'kind' },
    defaultSort: '-books',
  },
};

class BadRequest extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

// Checks and converts the URL filters: ?minPrice=20&sort=-price&page=2 -> { filters, sort, page, pageSize }.
// Throws a 400 error with a clear message for an unknown type, filter value or sort.
function parseListQuery(type, query = {}) {
  const def = TYPES[type];
  if (!def) throw Object.assign(new Error(`Unknown entity type "${type}". Types: ${Object.keys(TYPES).join(', ')}`), { status: 404 });
  const filters = {};
  for (const [name, kind] of Object.entries(def.filters)) {
    const raw = query[name];
    if (raw === undefined || raw === '') continue;
    const value = String(raw).trim();
    if (kind === 'text') filters[name] = value;
    else if (kind === 'int') {
      if (!/^-?\d+$/.test(value)) throw new BadRequest(`${name} must be a whole number`);
      filters[name] = Number(value);
    } else if (kind === 'number') {
      if (Number.isNaN(Number(value))) throw new BadRequest(`${name} must be a number`);
      filters[name] = Number(value);
    } else if (kind === 'bool') {
      if (!['true', 'false'].includes(value)) throw new BadRequest(`${name} must be true or false`);
      filters[name] = value === 'true';
    } else if (kind === 'site') {
      if (!SITES.includes(value)) throw new BadRequest(`Unknown site "${value}". Sites: ${SITES.join(', ')}`);
      filters[name] = value;
    } else if (kind === 'kind') {
      if (!KINDS.includes(value)) throw new BadRequest(`kind must be one of: ${KINDS.join(', ')}`);
      filters[name] = value;
    }
  }
  const unknown = Object.keys(query).filter((k) => !def.filters[k] && !['sort', 'page', 'pageSize'].includes(k));
  if (unknown.length) throw new BadRequest(`Unknown filter(s): ${unknown.join(', ')}. Filters for ${type}: ${Object.keys(def.filters).join(', ')}`);

  const sortText = String(query.sort || def.defaultSort);
  const desc = sortText.startsWith('-');
  const sortName = desc ? sortText.slice(1) : sortText;
  if (!def.sorts[sortName]) {
    throw new BadRequest(`Unknown sort "${sortText}". Sorts for ${type}: ${Object.keys(def.sorts).join(', ')} (add "-" in front for high to low)`);
  }
  const page = query.page === undefined ? 1 : Number(query.page);
  const pageSize = query.pageSize === undefined ? 20 : Number(query.pageSize);
  if (!Number.isInteger(page) || page < 1) throw new BadRequest('page must be a whole number, 1 or more');
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new BadRequest('pageSize must be a whole number from 1 to 100');

  return { type, filters, sort: { name: sortName, desc, sql: def.sorts[sortName] }, page, pageSize };
}

// Builds "WHERE ..." pieces with $1, $2... placeholders (never pasting user text into SQL).
function whereBuilder() {
  const parts = [];
  const params = [];
  return {
    params,
    add(sql, ...values) {
      // each "?" in sql becomes the next $n
      const text = sql.replace(/\?/g, () => {
        params.push(values.shift());
        return `$${params.length}`;
      });
      parts.push(text);
    },
    sql: () => (parts.length ? `WHERE ${parts.join(' AND ')}` : ''),
  };
}

const like = (text) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// ---------- lists ----------

async function listBooks({ filters: f, sort, page, pageSize }) {
  const w = whereBuilder();
  if (f.q) w.add(`title ILIKE ?`, like(f.q));
  if (f.authorId) w.add(`EXISTS (SELECT 1 FROM book_author ba WHERE ba.book_id = x.id AND ba.author_id = ?)`, f.authorId);
  if (f.author) {
    w.add(
      `EXISTS (SELECT 1 FROM book_author ba JOIN author a ON a.id = ba.author_id WHERE ba.book_id = x.id
               AND (a.name ILIKE ? OR array_to_string(a.aliases, ' ') ILIKE ?))`,
      like(f.author),
      like(f.author)
    );
  }
  if (f.subject && f.kind) w.add(`EXISTS (SELECT 1 FROM book_subject s WHERE s.book_id = x.id AND s.kind = ? AND s.name ILIKE ?)`, f.kind, like(f.subject));
  else if (f.subject) w.add(`EXISTS (SELECT 1 FROM book_subject s WHERE s.book_id = x.id AND s.name ILIKE ?)`, like(f.subject));
  else if (f.kind) w.add(`EXISTS (SELECT 1 FROM book_subject s WHERE s.book_id = x.id AND s.kind = ?)`, f.kind);
  if (f.site) w.add(`? = ANY(sites)`, f.site);
  if (f.multiSite !== undefined) w.add(f.multiSite ? `cardinality(sites) > 1` : `cardinality(sites) = 1`);
  if (f.minPrice !== undefined) w.add(`price >= ?`, f.minPrice);
  if (f.maxPrice !== undefined) w.add(`price <= ?`, f.maxPrice);
  if (f.minRating !== undefined) w.add(`rating >= ?`, f.minRating);
  if (f.minWords !== undefined) w.add(`word_count >= ?`, f.minWords);
  if (f.maxWords !== undefined) w.add(`word_count <= ?`, f.maxWords);

  const sql = `
    WITH x AS (
      SELECT b.id, b.title,
        ARRAY(SELECT DISTINCT s.site FROM book_source s WHERE s.book_id = b.id ORDER BY s.site) AS sites,
        (SELECT COUNT(*) FROM book_source s WHERE s.book_id = b.id)::int AS source_count,
        (SELECT MAX(s.word_count) FROM book_source s WHERE s.book_id = b.id) AS word_count,
        (SELECT MIN(s.price) FROM book_source s WHERE s.book_id = b.id)::float AS price,
        (SELECT MIN(s.currency) FROM book_source s WHERE s.book_id = b.id) AS currency,
        (SELECT MAX(s.rating) FROM book_source s WHERE s.book_id = b.id) AS rating,
        COALESCE((SELECT json_agg(json_build_object('id', a.id, 'name', a.name) ORDER BY a.name)
                  FROM author a WHERE a.id IN (SELECT ba.author_id FROM book_author ba WHERE ba.book_id = b.id)), '[]') AS authors,
        COALESCE((SELECT json_agg(DISTINCT s.name) FROM book_subject s WHERE s.book_id = b.id AND s.kind IN ('place', 'period')), '[]') AS setting
      FROM book b
    )
    SELECT *, COUNT(*) OVER ()::int AS total FROM x ${w.sql()}
    ORDER BY ${sort.sql} ${sort.desc ? 'DESC' : 'ASC'} NULLS LAST, id
    LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  const { rows } = await pool.query(sql, w.params);
  return {
    total: rows[0]?.total || 0,
    items: rows.map((r) => ({
      id: r.id,
      title: r.title,
      authors: r.authors,
      sites: r.sites,
      sourceCount: r.source_count,
      wordCount: r.word_count,
      price: r.price,
      currency: r.currency,
      rating: r.rating,
      setting: r.setting,
    })),
  };
}

async function listAuthors({ filters: f, sort, page, pageSize }) {
  const w = whereBuilder();
  if (f.q) w.add(`(name ILIKE ? OR array_to_string(aliases, ' ') ILIKE ?)`, like(f.q), like(f.q));
  if (f.site) w.add(`? = ANY(sites)`, f.site);
  if (f.bornAfter !== undefined) w.add(`birth_year >= ?`, f.bornAfter);
  if (f.bornBefore !== undefined) w.add(`birth_year <= ?`, f.bornBefore);
  if (f.minBooks !== undefined) w.add(`book_count >= ?`, f.minBooks);
  const sql = `
    WITH x AS (
      SELECT a.id, a.name, a.birth_year, a.death_year, a.aliases,
        (SELECT COUNT(DISTINCT ba.book_id) FROM book_author ba WHERE ba.author_id = a.id)::int AS book_count,
        ARRAY(SELECT DISTINCT d.site FROM book_author ba JOIN documents d ON d.id = ba.document_id
              WHERE ba.author_id = a.id ORDER BY d.site) AS sites
      FROM author a
    )
    SELECT *, COUNT(*) OVER ()::int AS total FROM x ${w.sql()}
    ORDER BY ${sort.sql} ${sort.desc ? 'DESC' : 'ASC'} NULLS LAST, id
    LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  const { rows } = await pool.query(sql, w.params);
  return {
    total: rows[0]?.total || 0,
    items: rows.map((r) => ({
      id: r.id,
      name: r.name,
      birthYear: r.birth_year,
      deathYear: r.death_year,
      aliases: r.aliases,
      bookCount: r.book_count,
      sites: r.sites,
    })),
  };
}

// A subject is one (kind, name_key) pair; its id is the smallest book_subject row id of the pair.
async function listSubjects({ filters: f, sort, page, pageSize }) {
  const w = whereBuilder();
  if (f.q) w.add(`name ILIKE ?`, like(f.q));
  if (f.kind) w.add(`kind = ?`, f.kind);
  if (f.site) w.add(`? = ANY(sites)`, f.site);
  if (f.minBooks !== undefined) w.add(`book_count >= ?`, f.minBooks);
  const sql = `
    WITH x AS (
      SELECT MIN(s.id) AS id, s.kind, MIN(s.name) AS name, s.name_key,
        COUNT(DISTINCT s.book_id)::int AS book_count,
        array_agg(DISTINCT d.site ORDER BY d.site) AS sites,
        bool_or(s.method = 'llm') AS by_ai
      FROM book_subject s JOIN documents d ON d.id = s.document_id
      GROUP BY s.kind, s.name_key
    )
    SELECT *, COUNT(*) OVER ()::int AS total FROM x ${w.sql()}
    ORDER BY ${sort.sql} ${sort.desc ? 'DESC' : 'ASC'} NULLS LAST, lower(name)
    LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  const { rows } = await pool.query(sql, w.params);
  return {
    total: rows[0]?.total || 0,
    items: rows.map((r) => ({ id: r.id, kind: r.kind, name: r.name, bookCount: r.book_count, sites: r.sites, readByAi: r.by_ai })),
  };
}

async function listEntities(type, query) {
  const parsed = parseListQuery(type, query);
  const run = { books: listBooks, authors: listAuthors, subjects: listSubjects }[type];
  const { total, items } = await run(parsed);
  return {
    type,
    filters: parsed.filters,
    sort: `${parsed.sort.desc ? '-' : ''}${parsed.sort.name}`,
    page: parsed.page,
    pageSize: parsed.pageSize,
    total,
    pages: Math.ceil(total / parsed.pageSize),
    items,
  };
}

// ---------- single records (with related records and their sources) ----------

const proof = (r) => ({
  documentId: r.document_id,
  version: r.version,
  sourceUrl: r.source_url,
  supportingText: r.supporting_text,
  method: r.method,
});

async function getBook(id) {
  const {
    rows: [b],
  } = await pool.query(`SELECT id, title, title_key, author_key, created_at FROM book WHERE id = $1`, [id]);
  if (!b) return null;
  const authors = await pool.query(
    `SELECT a.id, a.name, a.birth_year, a.death_year, a.aliases, ba.document_id, ba.version, ba.source_url, ba.supporting_text, ba.method
     FROM book_author ba JOIN author a ON a.id = ba.author_id WHERE ba.book_id = $1 ORDER BY a.name, ba.source_url`,
    [id]
  );
  const subjects = await pool.query(
    `SELECT (SELECT MIN(s2.id) FROM book_subject s2 WHERE s2.kind = s.kind AND s2.name_key = s.name_key) AS subject_id,
            s.kind, s.name, s.document_id, s.version, s.source_url, s.supporting_text, s.method
     FROM book_subject s WHERE s.book_id = $1 ORDER BY s.kind, s.name`,
    [id]
  );
  const sources = await pool.query(
    `SELECT s.*, d.title AS page_title FROM book_source s JOIN documents d ON d.id = s.document_id WHERE s.book_id = $1 ORDER BY s.site`,
    [id]
  );

  // One entry per author, with every page that names them as proof.
  const byAuthor = new Map();
  for (const r of authors.rows) {
    if (!byAuthor.has(r.id)) byAuthor.set(r.id, { id: r.id, name: r.name, birthYear: r.birth_year, deathYear: r.death_year, aliases: r.aliases, sources: [] });
    byAuthor.get(r.id).sources.push(proof(r));
  }
  const bySubject = new Map();
  for (const r of subjects.rows) {
    const key = `${r.kind}|${r.subject_id}`;
    if (!bySubject.has(key)) bySubject.set(key, { id: r.subject_id, kind: r.kind, name: r.name, sources: [] });
    bySubject.get(key).sources.push(proof(r));
  }
  return {
    type: 'books',
    id: b.id,
    title: b.title,
    matchKey: { title: b.title_key, authorSurname: b.author_key },
    authors: [...byAuthor.values()],
    subjects: [...bySubject.values()],
    sources: sources.rows.map((s) => ({
      site: s.site,
      documentId: s.document_id,
      version: s.version,
      sourceUrl: s.source_url,
      titleOnPage: s.title_on_page,
      wordCount: s.word_count,
      readingEase: s.reading_ease === null ? null : Number(s.reading_ease),
      callNumber: s.call_number,
      price: s.price === null ? null : Number(s.price),
      currency: s.currency,
      inStock: s.in_stock,
      rating: s.rating,
      upc: s.upc,
      supportingText: s.supporting_text,
      method: s.method,
      extractedAt: s.extracted_at,
    })),
  };
}

async function getAuthor(id) {
  const {
    rows: [a],
  } = await pool.query(`SELECT id, name, name_key, birth_year, death_year, aliases FROM author WHERE id = $1`, [id]);
  if (!a) return null;
  const links = await pool.query(
    `SELECT b.id AS book_id, b.title, d.site, ba.document_id, ba.version, ba.source_url, ba.supporting_text, ba.method
     FROM book_author ba JOIN book b ON b.id = ba.book_id JOIN documents d ON d.id = ba.document_id
     WHERE ba.author_id = $1 ORDER BY lower(b.title), d.site`,
    [id]
  );
  const books = new Map();
  for (const r of links.rows) {
    if (!books.has(r.book_id)) books.set(r.book_id, { id: r.book_id, title: r.title, sites: [], sources: [] });
    const book = books.get(r.book_id);
    if (!book.sites.includes(r.site)) book.sites.push(r.site);
    book.sources.push({ site: r.site, ...proof(r) });
  }
  return {
    type: 'authors',
    id: a.id,
    name: a.name,
    birthYear: a.birth_year,
    deathYear: a.death_year,
    aliases: a.aliases,
    matchKey: a.name_key,
    // every way the pages write this name: the proof for the merge
    writtenAs: [...new Set(links.rows.map((r) => r.supporting_text))],
    books: [...books.values()],
  };
}

// Any row id of the subject works; lists and book pages use the smallest one.
async function getSubject(id) {
  const {
    rows: [s],
  } = await pool.query(`SELECT kind, name, name_key FROM book_subject WHERE id = $1`, [id]);
  if (!s) return null;
  const links = await pool.query(
    `SELECT b.id AS book_id, b.title, s.document_id, s.version, s.source_url, s.supporting_text, s.method
     FROM book_subject s JOIN book b ON b.id = s.book_id
     WHERE s.kind = $1 AND s.name_key = $2 ORDER BY lower(b.title), s.source_url`,
    [s.kind, s.name_key]
  );
  const books = new Map();
  for (const r of links.rows) {
    if (!books.has(r.book_id)) books.set(r.book_id, { id: r.book_id, title: r.title, sources: [] });
    books.get(r.book_id).sources.push(proof(r));
  }
  return { type: 'subjects', id, kind: s.kind, name: s.name, bookCount: books.size, books: [...books.values()] };
}

async function getEntity(type, id) {
  const run = { books: getBook, authors: getAuthor, subjects: getSubject }[type];
  if (!run) throw Object.assign(new Error(`Unknown entity type "${type}". Types: ${Object.keys(TYPES).join(', ')}`), { status: 404 });
  return run(id);
}

module.exports = { listEntities, getEntity, parseListQuery, TYPES, KINDS };
