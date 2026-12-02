// The cleaner: turns a messy web page into a tidy document.
//
//   messy HTML  ->  { title, blocks, fields, bodyText }
//
// "blocks" keep the page's structure, in order, instead of one big blob of text:
//   { type: 'heading',   level: 2, text: 'Description' }
//   { type: 'paragraph', text: 'Pride and Prejudice may today be...' }
//   { type: 'list',      ordered: false, items: ['Fiction', 'Romance'] }
//   { type: 'table',     headers: ['Name', 'Value'], rows: [['UPC', 'a897...']] }
//   { type: 'quote',     text: 'It is a truth universally acknowledged...' }
//   { type: 'code',      text: 'npm install' }
const cheerio = require('cheerio');
const crypto = require('crypto');
const { rulesFor } = require('./siteRules');

// Junk on (almost) every website: code, styling, menus, page header/footer, forms, ads.
const JUNK = [
  'script', 'style', 'noscript', 'template', 'iframe', 'svg', 'canvas', 'picture', 'img',
  'nav', 'aside', 'form', 'button', 'input', 'select',
  '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]', '[aria-hidden="true"]',
  '.ad', '.ads', '.advert', '.advertisement', '.sponsor', '.cookie-banner', '.breadcrumb',
].join(', ');

const clean = (s) => s.replace(/\s+/g, ' ').trim();

// pageUrl (optional) is used to turn picture addresses into full addresses.
function cleanHtml(html, siteName, pageUrl) {
  const $ = cheerio.load(html);
  const rules = rulesFor(siteName);

  // 1. Read the site-specific details first (before we start deleting things).
  const fields = rules.fields($, pageUrl);
  const title = clean(rules.title($) || $('h1').first().text() || $('title').first().text());

  // 2. Throw away the junk.
  $(JUNK).remove();
  // The page-wide header and footer (logo, menus, copyright). A <header> INSIDE the
  // main article is kept, because it often holds the book title.
  $('header, footer').filter((_, el) => $(el).parents('main, article').length === 0).remove();
  for (const selector of rules.remove) $(selector).remove();
  if (rules.cleanup) rules.cleanup($);
  $('*').contents().filter((_, n) => n.type === 'comment').remove();

  // 3. Walk through the main part of the page, top to bottom, collecting blocks.
  const root = $('main').first().length ? $('main').first() : $('article').first().length ? $('article').first() : $('body');
  const blocks = [];
  walk($, root, blocks);

  return { title, blocks, fields, bodyText: blocksToText(blocks) };
}

// Looks at each element: known kinds become blocks, anything else (div, section...) is
// a box we open and look inside.
function walk($, parent, blocks) {
  parent.contents().each((_, node) => {
    if (node.type === 'text') {
      const t = clean($(node).text());
      if (t.length > 1) blocks.push({ type: 'paragraph', text: t }); // loose text inside a <div>
      return;
    }
    if (node.type !== 'tag') return;
    const el = $(node);
    const tag = node.tagName.toLowerCase();

    if (/^h[1-6]$/.test(tag)) {
      const t = clean(el.text());
      if (t) blocks.push({ type: 'heading', level: Number(tag[1]), text: t });
    } else if (tag === 'p') {
      const t = clean(el.text());
      if (t) blocks.push({ type: 'paragraph', text: t });
    } else if (tag === 'blockquote') {
      const t = clean(el.text());
      if (t) blocks.push({ type: 'quote', text: t });
    } else if (tag === 'pre') {
      const t = el.text().replace(/\s+$/, '').replace(/^\n+/, ''); // keep the spaces inside code
      if (t.trim()) blocks.push({ type: 'code', text: t });
    } else if (tag === 'ul' || tag === 'ol') {
      const items = el.children('li').map((_, li) => clean($(li).text())).get().filter(Boolean);
      if (items.length) blocks.push({ type: 'list', ordered: tag === 'ol', items });
    } else if (tag === 'table') {
      const table = readTable($, el);
      if (table.rows.length) blocks.push(table);
    } else {
      walk($, el, blocks);
    }
  });
}

// A table becomes rows and columns. If the first row is all <th>, it is the header row.
function readTable($, table) {
  let rows = table
    .find('tr')
    .map((_, tr) => [$(tr).children('th, td').map((_, c) => clean($(c).text())).get()])
    .get()
    .filter((cells) => cells.some((c) => c !== '')); // skip empty spacer rows
  let headers = [];
  const firstRow = table.find('tr').first();
  if (firstRow.children('td').length === 0 && firstRow.children('th').length > 1) {
    headers = rows.shift();
  }
  return { type: 'table', headers, rows };
}

// Plain text of all blocks, used for full-text search.
function blocksToText(blocks) {
  return blocks
    .map((b) => {
      if (b.type === 'list') return b.items.join('\n');
      if (b.type === 'table') return [b.headers, ...b.rows].map((r) => r.join(' | ')).join('\n');
      return b.text;
    })
    .join('\n');
}

// The "fingerprint" of a document. Same content -> same hash. Any change -> different hash.
// Junk (ads, scripts, menus) is removed BEFORE hashing, so a changing ad is NOT a change.
function contentHash({ title, blocks, fields }) {
  return crypto.createHash('sha256').update(JSON.stringify({ title, blocks, fields })).digest('hex');
}

module.exports = { cleanHtml, contentHash, blocksToText };
