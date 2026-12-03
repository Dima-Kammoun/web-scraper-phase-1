// Writes the cleaned documents to JSON files, one file per site, in the exports/ folder.
// Each document comes with its full version history, its tables (rows and columns) and its links.
//   npm run export                  -> every site that has documents
//   npm run export -- --limit 150   -> at most 150 documents per site
const fs = require('fs');
const path = require('path');
const pool = require('../src/db');

const OUT_DIR = path.join(__dirname, '..', 'exports');

function parseLimit(argv) {
  const i = argv.indexOf('--limit');
  return i >= 0 ? Number(argv[i + 1]) : null;
}

async function exportSite(site, limit) {
  // Documents with several versions first, so the versioning example is easy to find.
  const { rows: docs } = await pool.query(
    `SELECT id, page_id, url, site, title, blocks, fields, content_hash, version, crawled_at, removed
       FROM documents
      WHERE site = $1
      ORDER BY version DESC, id
      LIMIT $2`,
    [site, limit]
  );
  if (docs.length === 0) return 0;
  const ids = docs.map((d) => d.id);
  const pageIds = docs.map((d) => d.page_id);

  const [versions, tables, links] = await Promise.all([
    pool.query(
      `SELECT document_id, version, title, blocks, fields, content_hash, crawled_at
         FROM document_versions WHERE document_id = ANY($1) ORDER BY document_id, version`,
      [ids]
    ),
    pool.query(
      `SELECT document_id, version, table_index, headers, rows
         FROM doc_tables WHERE document_id = ANY($1) ORDER BY document_id, version, table_index`,
      [ids]
    ),
    pool.query(
      `SELECT source_page_id, target_url, link_text
         FROM links WHERE source_page_id = ANY($1) ORDER BY id`,
      [pageIds]
    ),
  ]);

  const groupBy = (list, key) => {
    const map = new Map();
    for (const row of list) {
      const k = row[key];
      if (!map.has(k)) map.set(k, []);
      const { [key]: _, ...rest } = row;
      map.get(k).push(rest);
    }
    return map;
  };
  const versionsByDoc = groupBy(versions.rows, 'document_id');
  const tablesByDoc = groupBy(tables.rows, 'document_id');
  const linksByPage = groupBy(links.rows, 'source_page_id');

  const out = docs.map(({ page_id, ...doc }) => ({
    ...doc,
    tables: (tablesByDoc.get(doc.id) || []).filter((t) => t.version === doc.version),
    links: linksByPage.get(page_id) || [],
    versions: versionsByDoc.get(doc.id) || [],
  }));

  const file = path.join(OUT_DIR, `${site}.json`);
  fs.writeFileSync(
    file,
    JSON.stringify({ site, exported_at: new Date().toISOString(), count: out.length, documents: out }, null, 2)
  );
  const multi = out.filter((d) => d.versions.length > 1).length;
  console.log(`${site}: ${out.length} documents -> exports/${site}.json (${multi} with several versions)`);
  return out.length;
}

async function main() {
  const limit = parseLimit(process.argv.slice(2));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { rows } = await pool.query(`SELECT DISTINCT site FROM documents ORDER BY site`);
  if (rows.length === 0) console.log('No documents yet. Run a crawl first.');
  for (const { site } of rows) await exportSite(site, limit);
  await pool.end();
}

main().catch(async (err) => {
  console.error('Export failed:', err.message);
  await pool.end();
  process.exit(1);
});
