// =====================================================================
// The Reading Room: the "brain" of the web page.
// It shows one screen at a time inside <main id="view">, and asks the API for data.
//
//   1. remembering who is logged in      6. screen: search (reading room)
//   2. talking to the API                7. screen: catalog (shelves)
//   3. safety + formatting helpers       8. screen: book page
//   4. covers (real or generated)        9. screen: dashboard (live)
//   5. screen: login                     10. choosing the screen (router)
//   (Phase 2 screens: Ask + Records, are in phase2.js)
// =====================================================================
'use strict';

const view = document.getElementById('view');
const announcer = document.getElementById('announcer');

// ---------- 1. Remembering who is logged in ----------
// sessionStorage = a small notebook in this browser tab. It survives a page refresh,
// and is thrown away when the tab is closed (safer than keeping the ticket forever).
let session = readSession(); // { token, user: { username, role } }

function readSession() {
  try {
    return JSON.parse(sessionStorage.getItem('session'));
  } catch {
    return null;
  }
}
function saveSession(s) {
  session = s;
  if (s) sessionStorage.setItem('session', JSON.stringify(s));
  else sessionStorage.removeItem('session');
}
const isAdmin = () => session?.user?.role === 'admin';

// ---------- 2. Talking to the API ----------
// Every request carries the login ticket ("Bearer <token>").
// If the API says 401 (ticket expired or invalid), we go back to the login screen.
async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (session) headers.Authorization = `Bearer ${session.token}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* empty answer */
  }
  if (res.status === 401 && session && path !== '/auth/login') {
    saveSession(null);
    location.hash = '#/login';
    throw new Error('Your session has ended. Please log in again.');
  }
  if (!res.ok) throw new Error(data.error || `The server answered ${res.status}`);
  return data;
}

// The sites ("library branches"), loaded once after login.
let sites = [];
const siteLabel = (name) => sites.find((s) => s.name === name)?.label || name;

// ---------- 3. Safety + formatting helpers ----------

// SAFETY: turns text into "harmless" text before it goes into the page.
// "<script>" becomes "&lt;script&gt;", which the browser shows as text and never runs.
// EVERY piece of crawled text goes through esc() before being shown.
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Only allow normal web links (never "javascript:..." links).
function safeUrl(url) {
  return /^https?:\/\//i.test(String(url || '')) ? String(url) : '';
}

// Search snippets mark matches as ⟦word⟧. We escape FIRST, then turn the markers into <mark>.
// Line breaks between blocks become " · " so the snippet reads as one short passage.
function highlight(snippet) {
  const oneLine = String(snippet ?? '').replace(/\s*\n+\s*/g, ' · ');
  return esc(oneLine).replace(/⟦([\s\S]*?)⟧/g, '<mark>$1</mark>').replace(/[⟦⟧]/g, '');
}

const fmtDate = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '–');
const fmtNum = (n) => Number(n || 0).toLocaleString();
const shortHash = (h) => String(h || '').slice(0, 8);

function stars(rating) {
  if (!rating) return '';
  const r = Math.max(0, Math.min(5, Number(rating)));
  return `<span class="stars" role="img" aria-label="${r} out of 5 stars">${'★'.repeat(r)}<span class="off">${'★'.repeat(5 - r)}</span></span>`;
}

function price(fields) {
  if (typeof fields.price !== 'number') return '';
  const text = new Intl.NumberFormat('en-GB', { style: 'currency', currency: fields.currency || 'GBP' }).format(fields.price);
  return `<span class="price">${esc(text)}</span>`;
}

// Stock badge: only for books.toscrape, the one site that has a shop with stock.
function availability(doc) {
  if (doc.site !== 'books') return '';
  const n = doc.fields?.inStock;
  return n > 0 ? `<span class="pill in">In stock · ${fmtNum(n)}</span>` : '<span class="pill out">Out of stock</span>';
}

// The short line under a title: author, or category, or note.
function byline(fields = {}) {
  if (fields.author) return `by ${fields.author}`;
  if (fields.category) return fields.category;
  return fields.note || '';
}

// Names for the site-specific fields shown on the book page.
const FIELD_LABELS = {
  author: 'Author', category: 'Category', price: 'Price', rating: 'Rating', inStock: 'Copies in stock', upc: 'UPC',
  wordCount: 'Words', readingEase: 'Reading ease', subjects: 'Subjects', collections: 'Collections',
  callNumber: 'Call number', note: 'Note', summary: 'Summary', readOnlineAt: 'Read online',
};
const HIDDEN_FIELDS = new Set(['cover', 'currency']);

function fieldValue(key, value, fields) {
  if (key === 'price') return price(fields);
  if (key === 'rating') return stars(value);
  if (key === 'readOnlineAt') {
    const url = safeUrl(value);
    return url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(new URL(url).hostname)}</a>` : esc(value);
  }
  if (Array.isArray(value)) return esc(value.join(' · '));
  if (typeof value === 'number') return esc(fmtNum(value));
  return esc(value);
}

function detailsList(fields = {}) {
  const rows = Object.entries(fields)
    .filter(([k, v]) => !HIDDEN_FIELDS.has(k) && v !== null && v !== '' && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `<dt>${esc(FIELD_LABELS[k] || k)}</dt><dd>${fieldValue(k, v, fields)}</dd>`);
  return rows.length ? `<dl class="details">${rows.join('')}</dl>` : '';
}

// Tells screen-reader users about live changes (used by the dashboard).
function announce(text) {
  announcer.textContent = text;
}

// ---------- 4. Covers (real picture, or one generated from the title) ----------

const COVER_COLOURS = ['#6b3a2e', '#1f3a2e', '#2f4858', '#5a3d5c', '#7a2e3a', '#3f5e3a', '#4a3426', '#384a6b', '#5e4a1f'];

// Same title -> same colour, every time (a tiny "hash" of the title picks the colour).
function colourFor(title) {
  let h = 0;
  for (const ch of String(title)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return COVER_COLOURS[h % COVER_COLOURS.length];
}

// Splits a title into short lines that fit on the cover.
function wrapTitle(title, maxChars = 14, maxLines = 5) {
  const lines = [];
  let line = '';
  for (const word of String(title).split(/\s+/).filter(Boolean)) {
    const w = word.length > maxChars ? word.slice(0, maxChars - 1) + '…' : word;
    if ((line + ' ' + w).trim().length <= maxChars) line = (line + ' ' + w).trim();
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = lines[maxLines - 1].replace(/.?$/, '…');
  }
  return lines.filter(Boolean);
}

function generatedCover(title, author = '') {
  const lines = wrapTitle(title || 'Untitled');
  const size = lines.length > 3 ? 18 : 21;
  const lineHeight = size * 1.2;
  const firstY = 125 - ((lines.length - 1) * lineHeight) / 2;
  const tspans = lines.map((l, i) => `<tspan x="104" y="${(firstY + i * lineHeight).toFixed(1)}">${esc(l)}</tspan>`).join('');
  const who = String(author).length > 26 ? String(author).slice(0, 25) + '…' : String(author);
  return `<svg viewBox="0 0 200 300" role="img" aria-label="Cover of ${esc(title)}">
    <rect width="200" height="300" fill="${colourFor(title)}"/>
    <rect width="14" height="300" fill="rgba(0,0,0,.22)"/>
    <rect x="26" y="26" width="156" height="248" fill="none" stroke="#d9b56a" stroke-width="2"/>
    <rect x="32" y="32" width="144" height="236" fill="none" stroke="#d9b56a" stroke-width=".8" opacity=".7"/>
    <text text-anchor="middle" fill="#f6efdf" font-family="Playfair Display, Georgia, serif" font-size="${size}" font-weight="700">${tspans}</text>
    <text x="104" y="222" text-anchor="middle" fill="#d9b56a" font-size="18">❦</text>
    <text x="104" y="252" text-anchor="middle" fill="#efe5cf" font-family="Georgia, serif" font-size="12" font-style="italic">${esc(who)}</text>
  </svg>`;
}

// A cover for any document: the real picture if there is one, otherwise a generated cover.
function coverHtml(doc) {
  const title = doc.title || 'Untitled';
  const author = doc.fields?.author || '';
  const url = safeUrl(doc.fields?.cover);
  if (!url) return `<span class="cover">${generatedCover(title, author)}</span>`;
  return `<span class="cover"><img src="${esc(url)}" alt="Cover of ${esc(title)}" loading="lazy" decoding="async"
    data-fallback-title="${esc(title)}" data-fallback-author="${esc(author)}" /></span>`;
}

// If a real cover picture fails to load, swap in the generated cover.
document.addEventListener(
  'error',
  (event) => {
    const img = event.target;
    if (img.tagName === 'IMG' && 'fallbackTitle' in img.dataset) {
      img.outerHTML = generatedCover(img.dataset.fallbackTitle, img.dataset.fallbackAuthor);
    }
  },
  true // "capture": error events do not bubble, so we listen on the way down
);

// ---------- shared pieces of screens ----------

function skeletonCards(n = 3) {
  return Array.from({ length: n }, () => '<div class="skeleton skeleton-card" aria-hidden="true"></div>').join('');
}

function messageBox(title, text, isError = false) {
  return `<div class="message ${isError ? 'error-box' : 'empty-shelf'}" role="${isError ? 'alert' : 'status'}">
    <svg width="90" height="44" viewBox="0 0 90 44" aria-hidden="true"><g fill="#b8893b"><rect x="8" y="10" width="8" height="28" fill="#7a2e3a"/><rect x="18" y="16" width="9" height="22"/><rect x="62" y="12" width="8" height="26" fill="#3f6b4f"/><rect x="0" y="38" width="90" height="4" rx="1"/></g></svg>
    <h2>${esc(title)}</h2><p>${esc(text)}</p></div>`;
}

// Page numbers like  ‹ 1 … 4 [5] 6 … 12 ›   (word = "Page" or "Shelf")
function pager(current, totalPages, hrefFor, word = 'Page') {
  if (totalPages <= 1) return '';
  const nums = new Set([1, totalPages, current - 1, current, current + 1].filter((n) => n >= 1 && n <= totalPages));
  const sorted = [...nums].sort((a, b) => a - b);
  const parts = [];
  if (current > 1) parts.push(`<a href="${hrefFor(current - 1)}" aria-label="Previous ${word.toLowerCase()}">‹</a>`);
  sorted.forEach((n, i) => {
    if (i && n - sorted[i - 1] > 1) parts.push('<span class="gap">…</span>');
    parts.push(`<a href="${hrefFor(n)}" ${n === current ? 'aria-current="page"' : ''} aria-label="${word} ${n}">${n === current ? `${word} ${n}` : n}</a>`);
  });
  if (current < totalPages) parts.push(`<a href="${hrefFor(current + 1)}" aria-label="Next ${word.toLowerCase()}">›</a>`);
  return `<nav class="pager" aria-label="${word}s">${parts.join('')}</nav>`;
}

// Builds "#/search?q=..&site=.." without empty values.
function hashWith(path, params) {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([k, v]) => v !== '' && v != null && !(k === 'page' && Number(v) === 1))
  );
  return `#/${path}${qs.toString() ? `?${qs}` : ''}`;
}

// ---------- 5. Screen: login ("library card") ----------

function showLogin() {
  document.title = 'Log in · The Reading Room';
  view.innerHTML = `
    <div class="login-wrap">
      <form class="library-card" id="login-form" novalidate>
        <div class="card-hole" aria-hidden="true"></div>
        <h1 class="nameplate">Library Card</h1>
        <p class="card-sub">Present your card to enter the reading room.</p>
        <label class="field-label" for="username">Name of reader</label>
        <input id="username" type="text" class="ruled" autocomplete="username" required />
        <label class="field-label" for="password">Password</label>
        <input id="password" type="password" autocomplete="current-password" required />
        <button class="btn" type="submit">Enter the library</button>
        <div class="form-error" id="login-error" role="alert"></div>
        <p class="hint">Admins also get the Librarian's Desk on the dashboard.</p>
      </form>
    </div>`;
  const form = document.getElementById('login-form');
  document.getElementById('username').focus();

  form.addEventListener('submit', async (event) => {
    event.preventDefault(); // stop the browser from reloading the page
    const username = document.getElementById('username').value.trim();
    const password = document.getElementById('password').value;
    const errorBox = document.getElementById('login-error');
    const button = form.querySelector('button');
    if (!username || !password) {
      errorBox.textContent = 'Please fill in both your name and password.';
      return;
    }
    errorBox.textContent = '';
    button.disabled = true;
    button.textContent = 'Checking your card…';
    try {
      const result = await api('/auth/login', { method: 'POST', body: { username, password } });
      saveSession(result); // keep the ticket
      location.hash = '#/search';
    } catch (err) {
      errorBox.textContent = err.message; // e.g. "Wrong username or password"
      button.disabled = false;
      button.textContent = 'Enter the library';
    }
  });
}

// ---------- 6. Screen: search (the reading room) ----------

function bookCard(doc, snippetHtml = '') {
  const f = doc.fields || {};
  const facts = [
    `<span class="pill site">${esc(siteLabel(doc.site))}</span>`,
    stars(f.rating),
    price(f),
    availability(doc),
    doc.version > 1 ? `<span class="pill edition">Edition ${doc.version}</span>` : '',
    doc.removed ? '<span class="pill removed">Removed from site</span>' : '',
  ].filter(Boolean);
  return `<article class="card">
    <a href="#/book/${doc.id}" tabindex="-1" aria-hidden="true">${coverHtml(doc)}</a>
    <div>
      <h3><a href="#/book/${doc.id}">${esc(doc.title)}</a></h3>
      ${byline(f) ? `<div class="byline">${esc(byline(f))}</div>` : ''}
      <div class="facts">${facts.join('')}</div>
      ${snippetHtml ? `<p class="snippet">${snippetHtml}</p>` : f.summary ? `<p class="snippet">${esc(f.summary)}</p>` : ''}
    </div>
  </article>`;
}

function branchButtons(activeSite) {
  const shown = sites.filter((s) => !s.demoOnly || s.documents > 0);
  const all = `<button type="button" data-site="" aria-pressed="${!activeSite}">All branches</button>`;
  return all + shown.map((s) => `<button type="button" data-site="${esc(s.name)}" aria-pressed="${activeSite === s.name}">${esc(s.label)} <span class="count">${fmtNum(s.documents)}</span></button>`).join('');
}

async function showSearch(params, alive) {
  const q = params.get('q') || '';
  const site = params.get('site') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  document.title = q ? `“${q}” · The Reading Room` : 'The Reading Room';

  view.innerHTML = `
    <section class="hero">
      <svg class="lamp" width="120" height="64" viewBox="0 0 120 64" aria-hidden="true">
        <defs><linearGradient id="shade" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#3f6b4f"/><stop offset="1" stop-color="#1f3a2e"/></linearGradient></defs>
        <ellipse cx="60" cy="40" rx="52" ry="9" fill="#d9b56a" opacity=".22"/>
        <path d="M22 30 Q60 2 98 30 Z" fill="url(#shade)" stroke="#b8893b" stroke-width="1.5"/>
        <rect x="57" y="30" width="6" height="22" fill="#b8893b"/><rect x="40" y="52" width="40" height="6" rx="3" fill="#b8893b"/>
      </svg>
      <h1>The Reading Room</h1>
      <p>Ask the catalog desk for any book across our library branches.</p>
      <form class="catalog-desk" role="search" id="search-form">
        <label for="q" class="visually-hidden">Search words</label>
        <input id="q" type="search" placeholder="Try: pride prejudice, poetry, “time machine”" value="${esc(q)}" />
        <button class="btn" type="submit">Search the stacks</button>
      </form>
      <div class="branches" role="group" aria-label="Library branch">${branchButtons(site)}</div>
    </section>
    <section id="results" aria-live="polite" aria-busy="true">${skeletonCards()}</section>`;

  document.getElementById('search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    location.hash = hashWith('search', { q: document.getElementById('q').value.trim(), site });
  });
  view.querySelector('.branches').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-site]');
    // Use what is in the box now, so words typed but not searched yet are not lost.
    if (btn) location.hash = hashWith('search', { q: document.getElementById('q').value.trim(), site: btn.dataset.site });
  });

  const results = document.getElementById('results');
  try {
    let html;
    if (!q) {
      // No search yet: show a few books from the shelves instead.
      const data = await api(`/documents?${new URLSearchParams({ pageSize: 6, ...(site && { site }) })}`);
      html = data.items.length
        ? `<h2 class="section-title">From the shelves${site ? ` of ${esc(siteLabel(site))}` : ''}</h2>${data.items.map((d) => bookCard(d)).join('')}
           <p class="on-wood-muted" style="text-align:center"><a href="${hashWith('catalog', { site })}">Browse all ${fmtNum(data.total)} books in the catalog →</a></p>`
        : messageBox('No books found on these shelves', 'Nothing has been collected yet. An admin can start a crawl on the dashboard.');
    } else {
      const pageSize = 10;
      const data = await api(`/search?${new URLSearchParams({ q, page, pageSize, ...(site && { site }) })}`);
      const pages = Math.ceil(data.total / pageSize);
      html = data.items.length
        ? `<h2 class="section-title">${fmtNum(data.total)} ${data.total === 1 ? 'volume' : 'volumes'} found</h2>
           ${data.items.map((d) => bookCard(d, highlight(d.snippet))).join('')}
           ${pager(page, pages, (n) => hashWith('search', { q, site, page: n }))}`
        : messageBox('No books found on these shelves', `Nothing matched “${q}”. Try other words or another branch.`);
    }
    if (!alive()) return;
    results.innerHTML = html;
  } catch (err) {
    if (!alive()) return;
    results.innerHTML = messageBox('The catalog desk could not answer', err.message, true);
  }
  results.setAttribute('aria-busy', 'false');
}

// ---------- 7. Screen: catalog (books on shelves) ----------

async function showCatalog(params, alive) {
  const site = params.get('site') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = 24;
  document.title = 'Catalog · The Reading Room';

  view.innerHTML = `
    <h1 style="margin-top:0">The Catalog</h1>
    <div class="branches shelf-filter" role="group" aria-label="Library branch">${branchButtons(site)}</div>
    <section id="shelves" aria-live="polite" aria-busy="true">${skeletonCards(2)}</section>`;
  view.querySelector('.shelf-filter').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-site]');
    if (btn) location.hash = hashWith('catalog', { site: btn.dataset.site });
  });

  const box = document.getElementById('shelves');
  try {
    const data = await api(`/documents?${new URLSearchParams({ page, pageSize, ...(site && { site }) })}`);
    if (!alive()) return;
    const pages = Math.ceil(data.total / pageSize);
    box.innerHTML = data.items.length
      ? `<p class="on-wood-muted">${fmtNum(data.total)} books${site ? ` in ${esc(siteLabel(site))}` : ''} · shelf ${page} of ${pages}</p>
         <div class="shelves">${data.items
           .map(
             (d) => `<a class="shelf-book" href="#/book/${d.id}" title="${esc(d.title)}">
               ${d.version > 1 ? `<span class="pill edition" style="background:var(--cream)">Ed. ${d.version}</span>` : ''}
               ${coverHtml(d)}<span class="shelf-title">${esc(d.title)}</span></a>`
           )
           .join('')}</div>
         ${pager(page, pages, (n) => hashWith('catalog', { site, page: n }), 'Shelf')}`
      : messageBox('No books found on these shelves', 'This branch has no books yet.');
  } catch (err) {
    if (!alive()) return;
    box.innerHTML = messageBox('The catalog could not be opened', err.message, true);
  }
  box.setAttribute('aria-busy', 'false');
}

// ---------- 8. Screen: book page ----------

// Turns the cleaned blocks back into readable HTML (every text escaped).
function renderBlocks(blocks = []) {
  return blocks
    .map((b) => {
      switch (b.type) {
        case 'heading': {
          const level = Math.min(6, Math.max(2, Number(b.level) + 1)); // the page title is the <h1>
          return `<h${level}>${esc(b.text)}</h${level}>`;
        }
        case 'paragraph':
          return `<p>${esc(b.text)}</p>`;
        case 'quote':
          return `<blockquote>${esc(b.text)}</blockquote>`;
        case 'code':
          return `<pre><code>${esc(b.text)}</code></pre>`;
        case 'list': {
          const tag = b.ordered ? 'ol' : 'ul';
          return `<${tag}>${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</${tag}>`;
        }
        case 'table': {
          const head = b.headers?.length ? `<thead><tr>${b.headers.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>` : '';
          const body = b.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
          return `<div class="ledger-table-wrap"><table class="ledger">${head}<tbody>${body}</tbody></table></div>`;
        }
        default:
          return '';
      }
    })
    .join('');
}

function describeChange(changes) {
  if (!changes) return '<span class="change first">First edition</span>';
  const parts = [];
  if (changes.title) parts.push('title changed');
  if (changes.content) parts.push('content changed');
  if (changes.fields?.length) parts.push(`details: ${changes.fields.join(', ')}`);
  return `<span class="change">${esc(parts.join(' · ') || 'no visible change')}</span>`;
}

function linksPanel(doc) {
  const out = doc.links_out || [];
  const inn = doc.linked_from || [];
  const item = (l) =>
    l.document_id
      ? `<li><a href="#/book/${l.document_id}">${esc(l.text || l.url)}</a></li>`
      : safeUrl(l.url)
        ? `<li><a class="ext" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.text || l.url)}</a></li>`
        : '';
  const first = out.slice(0, 12).map(item).join('');
  const rest = out.slice(12).map(item).join('');
  return `<section class="panel" aria-labelledby="links-h">
    <h2 id="links-h">Links</h2>
    <p class="muted" style="margin:0 0 6px">Books that link here (${inn.length})</p>
    ${inn.length ? `<ul class="link-list">${inn.map((l) => `<li><a href="#/book/${l.document_id}">${esc(l.title)}</a> <span class="muted">· ${esc(siteLabel(l.site))}</span></li>`).join('')}</ul>` : '<p class="muted" style="margin:0">None of our books link here.</p>'}
    <p class="muted" style="margin:14px 0 6px">Links on this page (${out.length})</p>
    ${out.length ? `<ul class="link-list">${first}</ul>${rest ? `<details><summary>Show ${out.length - 12} more</summary><ul class="link-list">${rest}</ul></details>` : ''}` : '<p class="muted" style="margin:0">No links.</p>'}
  </section>`;
}

async function showBook(id, params, alive) {
  document.title = 'Book · The Reading Room';
  view.innerHTML = `<div class="skeleton skeleton-line" style="width:40%"></div><div class="skeleton" style="height:320px;margin-top:16px"></div>`;
  if (!Number.isInteger(id) || id < 1) {
    view.innerHTML = messageBox('No such book', 'This book number does not exist.', true);
    return;
  }

  try {
    const [doc, history] = await Promise.all([api(`/documents/${id}`), api(`/documents/${id}/versions`)]);
    // Which edition to show: the latest, or an older one chosen in the history (?v=1).
    let shown = doc;
    const wanted = Number(params.get('v'));
    if (wanted && wanted !== doc.version) {
      const full = await api(`/documents/${id}/versions?include_content=true`);
      const old = full.versions.find((v) => v.version === wanted);
      if (old) shown = { ...doc, ...old };
    }
    if (!alive()) return;
    const f = shown.fields || {};
    document.title = `${shown.title} · The Reading Room`;
    // The title is already shown big at the top: skip it if the content starts with the same heading.
    const blocks = [...(shown.blocks || [])];
    if (blocks[0]?.type === 'heading' && blocks[0].text.trim() === String(shown.title).trim()) blocks.shift();
    const source = safeUrl(doc.url);

    view.innerHTML = `
      <button class="back link-btn" type="button" id="back-btn">← Back</button>
      ${shown.version !== doc.version ? `<div class="edition-banner" role="status">You are reading <strong>edition ${shown.version}</strong> (from ${esc(fmtDate(shown.crawled_at))}). <a href="#/book/${id}">Go to the latest edition (${doc.version}) →</a></div>` : ''}
      <section class="book-head">
        ${coverHtml(shown)}
        <div>
          <h1 tabindex="-1" id="book-title">${esc(shown.title)}</h1>
          ${byline(f) ? `<div class="byline">${esc(byline(f))}</div>` : ''}
          <div class="facts">
            <span class="pill site">${esc(siteLabel(doc.site))}</span>
            ${stars(f.rating)} ${price(f)} ${availability(shown)}
            <span class="pill edition">Edition ${shown.version} of ${doc.version}</span>
            ${doc.removed ? '<span class="pill removed">Removed from site</span>' : ''}
          </div>
          ${detailsList(f)}
          ${source ? `<a class="source-link" href="${esc(source)}" target="_blank" rel="noopener noreferrer">View the source page ↗</a>` : ''}
          <p class="on-wood-muted" style="font-size:14px;margin:6px 0 0">Collected ${esc(fmtDate(shown.crawled_at))} · fingerprint ${esc(shortHash(shown.content_hash))}</p>
        </div>
      </section>

      <div class="book-body">
        <article class="page" aria-label="Cleaned content">${renderBlocks(blocks) || '<p class="muted">This page has no text content.</p>'}</article>
        <aside class="side-panel">
          <section class="panel" aria-labelledby="history-h">
            <h2 id="history-h">Edition History</h2>
            <ol class="timeline">
              ${history.versions
                .map(
                  (v) => `<li class="${v.version === doc.version ? 'current' : ''}">
                    <a href="#/book/${id}${v.version === doc.version ? '' : `?v=${v.version}`}" aria-current="${v.version === shown.version}">
                      <span class="v">Edition ${v.version}</span>${v.version === doc.version ? ' <span class="muted">(latest)</span>' : ''}
                      <span class="when">${esc(fmtDate(v.crawled_at))}</span>
                      <span class="hash" title="Content fingerprint">#${esc(shortHash(v.content_hash))}</span>
                      ${describeChange(v.changes)}
                    </a></li>`
                )
                .join('')}
            </ol>
          </section>
          ${linksPanel(doc)}
        </aside>
      </div>

      <details class="raw-box" id="raw-box">
        <summary>Show the original downloaded page (raw HTML)</summary>
        <div id="raw-content"><p class="on-wood-muted">Loading…</p></div>
      </details>`;

    // Load the raw HTML only when someone opens the box (it can be big).
    document.getElementById('raw-box').addEventListener(
      'toggle',
      async (e) => {
        if (!e.target.open) return;
        const box = document.getElementById('raw-content');
        try {
          const raw = await api(`/pages/${doc.page_id}/raw`);
          box.innerHTML = `<p class="on-wood-muted">HTTP ${esc(raw.http_status)} · fetched ${esc(fmtDate(raw.fetched_at))} · ${fmtNum((raw.raw_html || '').length)} characters</p><pre>${esc(raw.raw_html || '')}</pre>`;
        } catch (err) {
          box.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
        }
      },
      { once: true }
    );
    // Back: to the previous screen if there is one, otherwise to the catalog.
    document.getElementById('back-btn').addEventListener('click', () => {
      if (window.history.length > 1) window.history.back();
      else location.hash = '#/catalog';
    });
    document.getElementById('book-title').focus({ preventScroll: true });
  } catch (err) {
    if (!alive()) return;
    view.innerHTML = messageBox('This book could not be opened', err.message, true);
  }
}

// ---------- 9. Screen: dashboard (live, refreshed every 3 seconds) ----------

async function showDashboard(params, alive) {
  document.title = 'Dashboard · The Reading Room';
  let selectedId = Number(params.get('crawl')) || null; // which crawl to look at (null = latest)
  let lastStatus = '';

  view.innerHTML = `
    <div class="dash-head">
      <h1>The Librarian's Ledger</h1>
      <span class="live idle" id="live"><span class="dot" aria-hidden="true"></span><span id="live-text">Connecting…</span></span>
    </div>
    <div class="counters" id="counters">${'<div class="counter skeleton" style="height:96px"></div>'.repeat(4)}</div>
    <section class="ledger-panel" id="progress-panel" aria-labelledby="progress-h"><h2 id="progress-h">Crawl progress</h2><div class="skeleton skeleton-line"></div></section>
    <section class="ledger-panel" id="errors-panel" aria-labelledby="errors-h"><h2 id="errors-h">Errors in this crawl</h2></section>
    ${isAdmin() ? deskHtml() : ''}
    <section class="ledger-panel" aria-labelledby="history-h"><h2 id="history-h">All crawls</h2><div id="crawl-list" class="ledger-table-wrap"></div></section>`;

  if (isAdmin()) bindDesk(() => refresh());

  // Clicking a crawl in "All crawls" shows its details above.
  document.getElementById('crawl-list').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-crawl]');
    if (!btn) return;
    selectedId = Number(btn.dataset.crawl);
    refresh();
  });

  async function refresh() {
    try {
      const [health, list, failed] = await Promise.all([
        api('/health'),
        api('/crawls'),
        isAdmin() ? api('/failed?pageSize=50') : Promise.resolve(null),
      ]);
      const id = selectedId || list.runningCrawl || list.items[0]?.id;
      const crawl = id ? await api(`/crawls/${id}`) : null;
      if (!alive()) return;
      renderLive(health);
      renderCounters(health, crawl);
      renderProgress(crawl);
      renderErrors(crawl);
      renderCrawlList(list.items, crawl?.id);
      if (failed) renderFailed(failed);
      if (crawl) {
        const status = `Crawl ${crawl.id} is ${crawl.status}: ${crawl.pages_fetched} pages fetched, ${crawl.errors} errors.`;
        if (crawl.status !== lastStatus) announce(status); // only speak when the status changes
        lastStatus = crawl.status;
      }
    } catch (err) {
      if (!alive()) return;
      const live = document.getElementById('live');
      live.className = 'live offline';
      document.getElementById('live-text').textContent = `Cannot reach the server (${err.message}). Retrying…`;
    }
  }

  await refresh();
  const timer = setInterval(refresh, 3000); // "polling": ask again every 3 seconds
  return () => clearInterval(timer); // stop asking when we leave this screen
}

function renderLive(health) {
  const live = document.getElementById('live');
  const running = health.activeWorkers > 0;
  live.className = `live ${running ? '' : 'idle'}`;
  document.getElementById('live-text').textContent = running
    ? `Crawl #${health.runningCrawl} running · updates every 3 s`
    : 'No crawl running · updates every 3 s';
}

function renderCounters(health, crawl) {
  const errors = crawl ? crawl.errors + (crawl.pages_rejected || 0) : 0;
  const counters = [
    ['Queue length', health.queueLength, 'pages waiting'],
    ['Active workers', health.activeWorkers, health.activeWorkers ? 'crawling now' : 'idle'],
    ['Pages fetched', crawl?.pages_fetched ?? 0, crawl ? `crawl #${crawl.id}` : 'no crawl yet'],
    ['Errors', errors, crawl ? `${crawl.errors} failed · ${crawl.pages_rejected || 0} rejected` : ''],
  ];
  document.getElementById('counters').innerHTML = counters
    .map(([label, n, sub], i) => `<div class="counter ${i === 3 && n > 0 ? 'alert' : ''}"><div class="num">${fmtNum(n)}</div><div class="lbl">${esc(label)}</div><div class="muted" style="font-size:13px">${esc(sub)}</div></div>`)
    .join('');
}

function renderProgress(crawl) {
  const panel = document.getElementById('progress-panel');
  if (!crawl) {
    panel.innerHTML = '<h2 id="progress-h">Crawl progress</h2><p class="muted">No crawl has run yet.</p>';
    return;
  }
  // Per site: pages handled so far, out of (handled + still waiting), capped by the page limit.
  const rows = crawl.progress
    .map((p) => {
      const handled = p.done + p.failed + p.blocked;
      const goal = Math.max(1, Math.min(crawl.max_pages, handled + p.queued));
      const pct = Math.min(100, Math.round((handled / goal) * 100));
      return `<div class="ribbon-row">
        <strong>${esc(siteLabel(p.site))}</strong>
        <div class="ribbon" role="progressbar" aria-label="${esc(siteLabel(p.site))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>
        <span class="nums">${fmtNum(handled)} / ${fmtNum(goal)} pages</span></div>`;
    })
    .join('');
  panel.innerHTML = `
    <h2 id="progress-h">Crawl #${crawl.id} <span class="sub">${esc(crawl.mode)} · ${esc(crawl.status)} · started ${esc(fmtDate(crawl.started_at))}${crawl.finished_at ? ` · finished ${esc(fmtDate(crawl.finished_at))}` : ''}</span></h2>
    ${rows || '<p class="muted">Waiting for the first page…</p>'}
    <p class="muted" style="margin:10px 0 0;font-size:15px">New or changed books: <strong>${fmtNum(crawl.pages_changed)}</strong> · unchanged: <strong>${fmtNum(crawl.pages_unchanged)}</strong> · rejected by the quality check: <strong>${fmtNum(crawl.pages_rejected || 0)}</strong> · limit ${fmtNum(crawl.max_pages)} pages per site, depth ${crawl.max_depth}</p>`;
}

function renderErrors(crawl) {
  const panel = document.getElementById('errors-panel');
  const failed = crawl?.error_details?.failed || [];
  const rejected = crawl?.error_details?.rejected || [];
  if (!failed.length && !rejected.length) {
    panel.innerHTML = '<h2 id="errors-h">Errors in this crawl</h2><p class="muted" style="margin:0">No errors. Every page behaved. ✓</p>';
    return;
  }
  const rows = [
    ...failed.map((f) => `<tr><td>Failed</td><td>${esc(siteLabel(f.site))}</td><td style="overflow-wrap:anywhere">${esc(f.url)}</td><td class="err">${esc(f.last_error)} (${fmtNum(f.attempts)} tries)</td></tr>`),
    ...rejected.map((r) => `<tr><td>Rejected</td><td>${esc(siteLabel(r.site))}</td><td style="overflow-wrap:anywhere">${esc(r.url)}</td><td class="err">${esc(r.reject_reason)}</td></tr>`),
  ];
  panel.innerHTML = `<h2 id="errors-h">Errors in this crawl</h2>
    <div class="ledger-table-wrap"><table class="ledger errors"><thead><tr><th>Kind</th><th>Branch</th><th>Address</th><th>What went wrong</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function renderCrawlList(items, selected) {
  document.getElementById('crawl-list').innerHTML = items.length
    ? `<table class="ledger"><thead><tr><th>#</th><th>Mode</th><th>Branches</th><th>Status</th><th>Fetched</th><th>Changed</th><th>Errors</th><th>Started</th></tr></thead><tbody>
        ${items
          .map(
            (c) => `<tr class="${c.id === selected ? 'selected' : ''}">
              <td><button class="link-btn" data-crawl="${c.id}" aria-label="Show crawl ${c.id}">#${c.id}</button></td>
              <td>${esc(c.mode)}</td><td>${esc(c.sites.map(siteLabel).join(', '))}</td><td>${esc(c.status)}</td>
              <td>${fmtNum(c.pages_fetched)}</td><td>${fmtNum(c.pages_changed)}</td><td>${fmtNum(c.errors + (c.pages_rejected || 0))}</td><td>${esc(fmtDate(c.started_at))}</td></tr>`
          )
          .join('')}</tbody></table>`
    : '<p class="muted">No crawls yet.</p>';
}

// ----- the Librarian's Desk (admins only) -----

function deskHtml() {
  return `<section class="ledger-panel desk" aria-labelledby="desk-h">
    <div class="desk-plate" id="desk-h">Librarian's Desk</div>
    <form class="desk-form" id="crawl-form">
      <fieldset>
        <legend>Branches to crawl</legend>
        ${sites.map((s) => `<label class="check"><input type="checkbox" name="site" value="${esc(s.name)}" ${s.demoOnly ? '' : 'checked'} /> ${esc(s.label)}</label>`).join('')}
      </fieldset>
      <fieldset>
        <legend>Kind of crawl</legend>
        <label class="check"><input type="radio" name="mode" value="full" checked /> Full: follow links from the start pages</label>
        <label class="check"><input type="radio" name="mode" value="incremental" /> Incremental: re-check known pages</label>
      </fieldset>
      <div>
        <label class="field-label" for="max-pages" style="margin-top:0">Pages per branch</label>
        <input id="max-pages" type="number" min="1" max="5000" value="50" />
      </div>
      <div><button class="btn" type="submit">Start crawl</button></div>
    </form>
    <p class="toast" id="crawl-toast" role="status"></p>
    <p class="desk-note">The demo site only works while <code>npm run demo-server</code> is running.</p>
    <h2 style="margin-top:22px">Failed pages <span class="sub">(the dead-letter list)</span></h2>
    <div id="failed-list" class="ledger-table-wrap"><div class="skeleton skeleton-line"></div></div>
  </section>`;
}

function bindDesk(refreshNow) {
  const form = document.getElementById('crawl-form');
  const toast = document.getElementById('crawl-toast');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const chosen = [...form.querySelectorAll('input[name="site"]:checked')].map((i) => i.value);
    const mode = form.querySelector('input[name="mode"]:checked').value;
    const maxPages = Number(document.getElementById('max-pages').value);
    if (!chosen.length) {
      toast.className = 'toast bad';
      toast.textContent = 'Choose at least one branch.';
      return;
    }
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      const crawl = await api('/crawls', { method: 'POST', body: { mode, sites: chosen, maxPages } });
      toast.className = 'toast ok';
      toast.textContent = `Crawl #${crawl.id} started. Watch it below.`;
      refreshNow();
    } catch (err) {
      toast.className = 'toast bad';
      toast.textContent = err.message; // e.g. "Crawl #7 is still running"
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('failed-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-retry]');
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = 'Retrying…';
    try {
      await api(`/failed/${btn.dataset.retry}/retry`, { method: 'POST' });
      announce('Retry started.');
    } catch (err) {
      toast.className = 'toast bad';
      toast.textContent = err.message;
    }
    refreshNow();
  });
}

function renderFailed(failed) {
  const box = document.getElementById('failed-list');
  if (!box) return;
  box.innerHTML = failed.items.length
    ? `<table class="ledger errors"><thead><tr><th>Address</th><th>Last error</th><th>Tries</th><th>When</th><th></th></tr></thead><tbody>
        ${failed.items
          .map(
            (f) => `<tr><td style="overflow-wrap:anywhere">${esc(f.url)}</td><td class="err">${esc(f.last_error)}</td><td>${fmtNum(f.attempts)}</td><td>${esc(fmtDate(f.failed_at))}</td>
              <td><button class="btn small" data-retry="${f.id}" ${f.retrying ? 'disabled' : ''}>${f.retrying ? 'Retrying…' : 'Retry'}</button></td></tr>`
          )
          .join('')}</tbody></table>`
    : '<p class="muted" style="margin:0">No failed pages. ✓</p>';
}

// ---------- 10. Choosing the screen ("router") ----------
// The part after # in the address decides the screen: #/search, #/catalog, #/book/5, #/dashboard

let leaveScreen = null; // clean-up of the current screen (e.g. stop the dashboard timer)
let screenNumber = 0; // lets a slow screen know that the user has already moved on

async function router() {
  if (leaveScreen) leaveScreen();
  leaveScreen = null;
  const myNumber = ++screenNumber;
  const alive = () => myNumber === screenNumber;

  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [name = 'search', id] = path.split('/'); // #/record/books/45 -> name "record", id "books"
  const params = new URLSearchParams(query);
  const topbar = document.getElementById('topbar');

  if (!session) {
    topbar.hidden = true;
    return showLogin();
  }
  topbar.hidden = false;
  document.getElementById('who').textContent = `${session.user.username} · ${session.user.role === 'admin' ? 'librarian' : 'reader'}`;
  document.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === (name === 'record' ? 'records' : name || 'search')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });

  if (!sites.length) {
    try {
      sites = (await api('/sites')).items;
    } catch {
      /* the screens still work with plain site names */
    }
    if (!alive()) return;
  }

  try {
    switch (name || 'search') {
      case 'search':
        return await showSearch(params, alive);
      case 'catalog':
        return await showCatalog(params, alive);
      case 'book':
        return await showBook(Number(id), params, alive);
      // Phase 2 screens (public/phase2.js)
      case 'ask':
        return await showAsk(params, alive);
      case 'records':
        return await showRecords(id || 'books', params, alive);
      case 'record':
        return await showRecord(id, Number(path.split('/')[2]), alive);
      case 'dashboard': {
        const stop = await showDashboard(params, alive);
        if (alive()) leaveScreen = stop;
        else stop();
        return;
      }
      case 'login':
        location.hash = '#/search';
        return;
      default:
        view.innerHTML = messageBox('This shelf does not exist', 'Use the menu at the top to find your way.', true);
    }
  } catch (err) {
    if (alive()) view.innerHTML = messageBox('Something went wrong', err.message, true);
  }
}

document.getElementById('logout').addEventListener('click', () => {
  saveSession(null);
  sites = [];
  location.hash = '#/login';
  router();
});

window.addEventListener('hashchange', router);
router();
