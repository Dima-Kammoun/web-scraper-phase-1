// The chunker: cuts one saved book page into small pieces ("chunks") for the AI.
// It follows the page's own structure (headings and blocks), never a fixed number of letters:
//   - a new heading starts a new piece
//   - a table is only ever cut between two rows, never inside a row
//   - a very long paragraph is cut between two sentences
// Each piece remembers its "heading path", e.g. "The Italian > Description".
//
// Two modes, so we can compare them with the Phase 2 evaluation questions:
//   'section' -> one piece per heading section (small, precise pieces, max ~1000 letters)
//   'merged'  -> neighbouring sections glued together (fewer, bigger pieces, max ~1500 letters)
const crypto = require('crypto');

const MAX_CHARS = { section: 1000, merged: 1500 };

// Sections that are the same "website furniture" on every Standard Ebooks page (download links,
// "help improve this ebook", lists of sources...). They never answer a question about a book,
// and in tests they pushed the useful pieces out of the top results, so they are not kept.
const SKIP_SECTIONS = [
  /^read free$/i,
  /^download for ereaders$/i,
  /^read online$/i,
  /^a brief history of this ebook$/i,
  /^more details$/i,
  /^sources$/i,
  /^transcriptions$/i,
  /^page scans$/i,
  /^improve this ebook$/i,
];
const isSkipped = (path) => path.slice(1).some((heading) => SKIP_SECTIONS.some((re) => re.test(heading)));

// Site fields from Phase 1 (author, subjects, price...) are not in the page text,
// so they become their own "Book details" piece. Pictures and links are left out.
const FIELD_LABELS = {
  author: 'Author',
  subjects: 'Subjects',
  collections: 'Collections',
  summary: 'Summary',
  wordCount: 'Word count',
  readingEase: 'Reading ease (Flesch score)',
  price: 'Price',
  currency: 'Currency',
  rating: 'Rating (out of 5 stars)',
  inStock: 'Copies in stock',
  category: 'Category',
  upc: 'UPC',
  note: 'Publication note',
  callNumber: 'Library call number',
};

function detailsText(fields = {}) {
  return Object.entries(FIELD_LABELS)
    .filter(([key]) => fields[key] !== undefined && fields[key] !== '')
    .map(([key, label]) => `${label}: ${Array.isArray(fields[key]) ? fields[key].join(', ') : fields[key]}`)
    .join('\n');
}

// One block -> a list of text lines. A table gives one line per row (rows are never cut).
function blockLines(block) {
  switch (block.type) {
    case 'list':
      return block.items.map((item, i) => (block.ordered ? `${i + 1}. ${item}` : `- ${item}`));
    case 'table':
      return block.rows.map((row) =>
        block.headers.length
          ? row.map((cell, i) => `${block.headers[i] || ''}: ${cell}`.trim()).join('; ')
          : row.join(' ')
      );
    default:
      return [block.text];
  }
}

// A line longer than `max` (a huge paragraph) is cut between sentences.
function splitLongLine(line, max) {
  if (line.length <= max) return [line];
  const sentences = line.match(/[^.!?]+[.!?]+["'’”)]*\s*|[^.!?]+$/g) || [line];
  const parts = [];
  let current = '';
  for (const s of sentences) {
    if (current && current.length + s.length > max) {
      parts.push(current.trim());
      current = '';
    }
    current += s;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

// Groups the page into sections: { path: ['The Italian', 'Description'], lines: [...] }.
function toSections(doc) {
  const sections = [];
  const details = detailsText(doc.fields);
  if (details) sections.push({ path: [doc.title, 'Book details'], lines: details.split('\n') });

  const headings = []; // the current heading for each level: [h1, h2, h3, ...]
  let current = { path: [doc.title], lines: [] };
  for (const block of doc.blocks || []) {
    if (block.type === 'heading') {
      if (current.lines.length) sections.push(current);
      headings.length = block.level - 1; // a new h2 forgets the old h2 and h3
      headings[block.level - 1] = block.text;
      const path = headings.filter(Boolean);
      if (path[0] !== doc.title) path.unshift(doc.title); // the book title always comes first
      current = { path, lines: [] };
    } else {
      current.lines.push(...blockLines(block));
    }
  }
  if (current.lines.length) sections.push(current);
  return sections.filter((s) => !isSkipped(s.path));
}

// Puts lines together into pieces no longer than `max` letters, cutting only between lines.
function packLines(lines, max) {
  const pieces = [];
  let current = [];
  let size = 0;
  for (const line of lines.flatMap((l) => splitLongLine(l, max))) {
    if (current.length && size + line.length + 1 > max) {
      pieces.push(current);
      current = [];
      size = 0;
    }
    current.push(line);
    size += line.length + 1;
  }
  if (current.length) pieces.push(current);
  return pieces;
}

// The main function: one document -> a list of chunks.
// Each chunk: { index, headingPath, text, contentHash }. The text starts with its heading path,
// so a piece about "Description" still says which book it belongs to.
function chunkDocument(doc, mode = 'section') {
  if (!MAX_CHARS[mode]) throw new Error(`Unknown chunking mode: ${mode}`);
  const max = MAX_CHARS[mode];

  // Step 1: each section becomes one or more pieces (cut only if it is too long).
  let pieces = [];
  for (const section of toSections(doc)) {
    for (const lines of packLines(section.lines, max)) {
      pieces.push({ paths: [section.path.join(' > ')], body: lines.join('\n') });
    }
  }

  // Step 2 (merged mode only): glue small neighbouring pieces together.
  // Each glued part keeps its own heading on a line before it ("Description:"),
  // so the AI still knows which part of the page a sentence comes from.
  if (mode === 'merged') {
    const withHeading = (p) => `${p.paths[0].split(' > ').pop()}:\n${p.body}`;
    const merged = [];
    for (const piece of pieces) {
      const last = merged[merged.length - 1];
      const part = withHeading(piece);
      if (last && last.body.length + part.length + 1 <= max) {
        last.paths.push(piece.paths[0]);
        last.body += `\n${part}`;
      } else merged.push({ paths: [...piece.paths], body: part });
    }
    pieces = merged;
  }

  return pieces.map((piece, index) => {
    // One section: "The Italian > Read free > Read online".
    // Several glued sections: "The Italian > Read free, Download for ereaders, Read online".
    const names = [...new Set(piece.paths.map((p) => p.split(' > ').pop()))];
    const headingPath = piece.paths.length === 1 ? piece.paths[0] : `${doc.title} > ${names.join(', ')}`;
    const text = `${headingPath}\n${piece.body}`;
    return { index, headingPath, text, contentHash: hashText(text) };
  });
}

// A short "fingerprint" of a text. Same text -> same hash, so we never embed it twice.
function hashText(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

module.exports = { chunkDocument, hashText, MAX_CHARS };
