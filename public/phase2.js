// =====================================================================
// The Reading Room, Phase 2 screens. Loaded BEFORE app.js, which calls them from its router.
// They use app.js helpers (api, esc, safeUrl, view, messageBox, pager, hashWith, siteLabel, fmtNum, stars).
//
//   A. Ask the Librarian  (#/ask?q=...)              POST /ask: answer with numbered citations
//   B. Records browser    (#/records/books?...)      GET /entities/:type: filters, sorting, pages
//   C. One record         (#/record/books/45)        GET /entities/:type/:id: related records + sources
// Every text from the API goes through esc(), and every outside link through safeUrl().
// =====================================================================
'use strict';

// ---------- A. Ask the Librarian ----------

// Answers already received in this tab: going "Back" to a question does not ask the AI again.
const answerCache = new Map();

const EXAMPLE_QUESTIONS = [
  'Who wrote The Italian, and when was the author born?',
  'How many words is Pride and Prejudice?',
  'What is Sanine about?',
  'What is the price of A Light in the Attic?',
];

// "… was born in 1764 [1]." -> the [1] becomes a small link that opens source 1.
function answerHtml(answer, citations) {
  const byNumber = new Map(citations.map((c) => [c.n, c]));
  return esc(answer)
    .split(/\n{2,}/)
    .map((para) =>
      `<p>${para.replace(/\[(\d+)\]/g, (whole, n) => {
        const c = byNumber.get(Number(n));
        const url = c && safeUrl(c.url);
        if (!url) return whole;
        return `<a class="cite" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(c.title)} — opens the source page">[${n}]</a>`;
      })}</p>`
    )
    .join('');
}

function citationList(citations) {
  return `<ol class="citations">${citations
    .map((c) => {
      const url = safeUrl(c.url);
      return `<li value="${c.n}">
        <div class="cite-head">
          <strong>${esc(c.title)}</strong>
          <span class="pill site">${esc(siteLabel(c.site))}</span>
          ${c.version ? `<span class="pill edition">Edition ${esc(c.version)}</span>` : ''}
        </div>
        ${c.headingPath ? `<div class="muted cite-path">${esc(c.headingPath)}</div>` : ''}
        ${c.snippet ? `<blockquote>${esc(c.snippet)}</blockquote>` : ''}
        <div class="cite-links">
          ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open the source page ↗</a>` : ''}
          ${c.documentId ? `<a href="#/book/${Number(c.documentId)}">See it in the Reading Room</a>` : ''}
        </div>
      </li>`;
    })
    .join('')}</ol>`;
}

async function showAsk(params, alive) {
  const q = params.get('q') || '';
  const site = params.get('site') || '';
  document.title = q ? `Ask: “${q}” · The Reading Room` : 'Ask the Librarian · The Reading Room';

  view.innerHTML = `
    <section class="hero">
      <h1>Ask the Librarian</h1>
      <p>Ask a question in plain words. The answer comes only from our books, and every claim shows where it was found.</p>
      <form class="catalog-desk ask-desk" id="ask-form">
        <label for="question" class="visually-hidden">Your question</label>
        <input id="question" type="search" maxlength="500" placeholder="Try: Who wrote The Italian?" value="${esc(q)}" />
        <button class="btn" type="submit">Ask</button>
      </form>
      <div class="branches" role="group" aria-label="Only this library branch">${branchButtons(site)}</div>
      ${q ? '' : `<p class="on-wood-muted examples">Examples: ${EXAMPLE_QUESTIONS.map((e) => `<a href="${hashWith('ask', { q: e })}">${esc(e)}</a>`).join(' · ')}</p>`}
    </section>
    <section id="answer" aria-live="polite" aria-busy="${q ? 'true' : 'false'}"></section>`;

  document.getElementById('ask-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = document.getElementById('question').value.trim();
    if (text) location.hash = hashWith('ask', { q: text, site });
  });
  view.querySelector('.branches').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-site]');
    // Use what is in the box now, so a question typed but not sent yet is not lost.
    const text = document.getElementById('question').value.trim();
    if (btn) location.hash = hashWith('ask', { q: text, site: btn.dataset.site });
  });
  if (!q) return;

  const box = document.getElementById('answer');
  const key = `${site}|${q}`;
  let result = answerCache.get(key);
  if (!result) {
    // A local AI model can take a while: show a counter so the page does not look stuck.
    const started = Date.now();
    const tick = () => {
      if (!alive()) return clearInterval(timer);
      const s = Math.round((Date.now() - started) / 1000);
      box.innerHTML = `<div class="panel answer-panel waiting"><p><span class="spinner" aria-hidden="true"></span>
        The librarian is reading the shelves… <span class="muted">${s} s</span></p>
        <p class="muted">The answer is written by a local AI model; the first question can take up to a minute.</p></div>`;
    };
    tick();
    const timer = setInterval(tick, 1000);
    try {
      result = await api('/ask', { method: 'POST', body: { question: q, ...(site && { site }) } });
      answerCache.set(key, result);
    } catch (err) {
      clearInterval(timer);
      if (!alive()) return;
      box.innerHTML = messageBox('The librarian could not answer', `${err.message} (Is the worker running? npm run worker)`, true);
      box.setAttribute('aria-busy', 'false');
      return;
    }
    clearInterval(timer);
  }
  if (!alive()) return;

  if (result.refused) {
    box.innerHTML = `<div class="panel answer-panel refused">
      <h2>Not in our books</h2>
      <p>${esc(result.answer)}</p>
      <p class="muted">The librarian only answers from the pages it found. None of them contained the answer, so it says so instead of guessing.</p>
    </div>`;
  } else {
    box.innerHTML = `<article class="panel answer-panel">
      <h2>Answer</h2>
      <div class="answer-text">${answerHtml(result.answer, result.citations)}</div>
      ${result.removedCitations?.length ? `<p class="muted small-note">Removed ${result.removedCitations.length} citation(s) to sources that were not given to the AI: [${result.removedCitations.map(Number).join('], [')}].</p>` : ''}
      <h3 class="sources-title">Sources</h3>
      ${citationList(result.citations)}
    </article>`;
  }
  box.setAttribute('aria-busy', 'false');
}

// ---------- B. Records browser (Track 2 entities) ----------

const RECORD_TYPES = {
  books: { label: 'Books', one: 'book' },
  authors: { label: 'Authors', one: 'author' },
  subjects: { label: 'Subjects', one: 'subject' },
};
const KIND_LABELS = { subject: 'Subject', category: 'Category', place: 'Place', period: 'Period' };
const SITE_OPTIONS = ['standardebooks', 'onlinebooks', 'books'];

// The filter boxes of each type: [name, label, input kind, extra]
const RECORD_FILTERS = {
  books: [
    ['q', 'Title', 'text', 'e.g. pimpernel'],
    ['author', 'Author', 'text', 'e.g. Austen'],
    ['subject', 'Subject, place or period', 'text', 'e.g. detective'],
    ['kind', 'Kind of subject', 'kind'],
    ['site', 'Found on', 'site'],
    ['multiSite', 'Only books on 2+ sites', 'check'],
    ['minWords', 'Words, at least', 'number'],
    ['maxWords', 'Words, at most', 'number'],
    ['minPrice', 'Price £, at least', 'number'],
    ['maxPrice', 'Price £, at most', 'number'],
    ['minRating', 'Stars, at least', 'rating'],
  ],
  authors: [
    ['q', 'Name (any spelling)', 'text', 'e.g. Mikhail'],
    ['site', 'Found on', 'site'],
    ['bornAfter', 'Born in or after', 'number'],
    ['bornBefore', 'Born in or before', 'number'],
    ['minBooks', 'Books, at least', 'number'],
  ],
  subjects: [
    ['q', 'Name', 'text', 'e.g. war'],
    ['kind', 'Kind', 'kind'],
    ['site', 'Found on', 'site'],
    ['minBooks', 'Books, at least', 'number'],
  ],
};

// The table columns of each type: [label, sort name or '', cell html]
const RECORD_COLUMNS = {
  books: [
    ['Title', 'title', (b) => `<a href="#/record/books/${b.id}">${esc(b.title)}</a>`],
    ['Author', '', (b) => b.authors.map((a) => `<a href="#/record/authors/${a.id}">${esc(a.name)}</a>`).join(', ') || '<span class="muted">–</span>'],
    ['Found on', 'sources', (b) => b.sites.map((s) => `<span class="pill site">${esc(siteLabel(s))}</span>`).join(' ')],
    ['Words', 'words', (b) => (b.wordCount ? fmtNum(b.wordCount) : '')],
    ['Price', 'price', (b) => (b.price != null ? `£${Number(b.price).toFixed(2)}` : '')],
    ['Stars', 'rating', (b) => stars(b.rating)],
    ['Setting (AI)', '', (b) => esc(b.setting.join(' · '))],
  ],
  authors: [
    ['Name', 'name', (a) => `<a href="#/record/authors/${a.id}">${esc(a.name)}</a>`],
    ['Born', 'born', (a) => esc(a.birthYear ?? '')],
    ['Died', 'died', (a) => esc(a.deathYear ?? '')],
    ['Also written', '', (a) => esc(a.aliases.join(' · '))],
    ['Books', 'books', (a) => fmtNum(a.bookCount)],
    ['Found on', '', (a) => a.sites.map((s) => `<span class="pill site">${esc(siteLabel(s))}</span>`).join(' ')],
  ],
  subjects: [
    ['Name', 'name', (s) => `<a href="#/record/subjects/${s.id}">${esc(s.name)}</a>`],
    ['Kind', 'kind', (s) => `${esc(KIND_LABELS[s.kind] || s.kind)}${s.readByAi ? ' <span class="pill edition" title="Read by the AI from the description">AI</span>' : ''}`],
    ['Books', 'books', (s) => fmtNum(s.bookCount)],
    ['Found on', '', (s) => s.sites.map((x) => `<span class="pill site">${esc(siteLabel(x))}</span>`).join(' ')],
  ],
};

function filterInput([name, label, kind, hint], params) {
  const value = params.get(name) || '';
  const id = `f-${name}`;
  const select = (options) =>
    `<select id="${id}" name="${name}"><option value="">Any</option>${options
      .map(([v, text]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(text)}</option>`)
      .join('')}</select>`;
  let input;
  if (kind === 'kind') input = select(Object.entries(KIND_LABELS));
  else if (kind === 'site') input = select(SITE_OPTIONS.map((s) => [s, siteLabel(s)]));
  else if (kind === 'rating') input = select([1, 2, 3, 4, 5].map((n) => [String(n), `${n}★ or more`]));
  else if (kind === 'check') {
    return `<label class="check filter-check"><input type="checkbox" name="${name}" value="true" ${value === 'true' ? 'checked' : ''}/> ${esc(label)}</label>`;
  } else input = `<input id="${id}" name="${name}" type="${kind === 'number' ? 'number' : 'search'}" value="${esc(value)}" ${hint ? `placeholder="${esc(hint)}"` : ''}/>`;
  return `<div class="filter"><label class="field-label" for="${id}">${esc(label)}</label>${input}</div>`;
}

async function showRecords(type, params, alive) {
  if (!RECORD_TYPES[type]) {
    location.hash = '#/records/books';
    return;
  }
  const page = Math.max(1, Number(params.get('page')) || 1);
  const sort = params.get('sort') || '';
  document.title = `${RECORD_TYPES[type].label} · Records · The Reading Room`;
  const current = Object.fromEntries([...params.entries()].filter(([k]) => k !== 'page'));

  view.innerHTML = `
    <h1 style="margin-top:0">The Records Room</h1>
    <p class="on-wood-muted intro">Clean records made from the crawled pages: every book and author appears <strong>once</strong>,
      even when several sites list it, and every fact links back to the page it was read from.</p>
    <nav class="branches record-tabs" aria-label="Record type">${Object.entries(RECORD_TYPES)
      .map(([t, d]) => `<a href="#/records/${t}" ${t === type ? 'aria-current="page"' : ''}>${d.label} <span class="count" data-count="${t}"></span></a>`)
      .join('')}</nav>
    <form class="panel record-filters" id="filters">
      <div class="filter-grid">${RECORD_FILTERS[type].map((f) => filterInput(f, params)).join('')}</div>
      <div class="filter-actions">
        <button class="btn small" type="submit">Filter</button>
        <a class="btn ghost small" href="#/records/${type}">Clear</a>
      </div>
    </form>
    <section id="records" aria-live="polite" aria-busy="true">${skeletonCards(1)}</section>`;

  document.getElementById('filters').addEventListener('submit', (e) => {
    e.preventDefault();
    const values = Object.fromEntries([...new FormData(e.target).entries()].map(([k, v]) => [k, String(v).trim()]));
    location.hash = hashWith(`records/${type}`, { ...values, sort });
  });

  // The counts on the tabs (total of each type, without filters).
  for (const t of Object.keys(RECORD_TYPES)) {
    api(`/entities/${t}?pageSize=1`)
      .then((d) => {
        const el = view.querySelector(`[data-count="${t}"]`);
        if (el && alive()) el.textContent = fmtNum(d.total);
      })
      .catch(() => {});
  }

  const box = document.getElementById('records');
  try {
    const data = await api(`/entities/${type}?${new URLSearchParams({ ...current, page, pageSize: 25 })}`);
    if (!alive()) return;
    const sortName = data.sort.replace(/^-/, '');
    const desc = data.sort.startsWith('-');
    const head = RECORD_COLUMNS[type]
      .map(([label, sortKey]) => {
        if (!sortKey) return `<th scope="col">${esc(label)}</th>`;
        const active = sortKey === sortName;
        // Click: sort by this column; click again: the other direction.
        const next = active && !desc ? `-${sortKey}` : sortKey;
        const arrow = active ? (desc ? ' ▼' : ' ▲') : '';
        return `<th scope="col" aria-sort="${active ? (desc ? 'descending' : 'ascending') : 'none'}">
          <a class="sort-link" href="${hashWith(`records/${type}`, { ...current, sort: next })}">${esc(label)}${arrow}</a></th>`;
      })
      .join('');
    box.innerHTML = data.items.length
      ? `<div class="ledger-panel">
           <h2>${fmtNum(data.total)} ${data.total === 1 ? RECORD_TYPES[type].one : RECORD_TYPES[type].label.toLowerCase()}
             <span class="sub">page ${data.page} of ${data.pages} · click a column title to sort</span></h2>
           <div class="ledger-table-wrap"><table class="ledger records-table">
             <thead><tr>${head}</tr></thead>
             <tbody>${data.items.map((item) => `<tr>${RECORD_COLUMNS[type].map(([, , cell]) => `<td>${cell(item)}</td>`).join('')}</tr>`).join('')}</tbody>
           </table></div>
         </div>
         ${pager(data.page, data.pages, (n) => hashWith(`records/${type}`, { ...current, page: n }))}`
      : messageBox('No records match', 'Try fewer filters, or press Clear.');
  } catch (err) {
    if (!alive()) return;
    box.innerHTML = messageBox('The records could not be opened', err.message, true);
  }
  box.setAttribute('aria-busy', 'false');
}

// ---------- C. One record, with related records and source links ----------

// "Read from <page> (edition 1): “Austen, Jane, 1775-1817”"
function proofLine(p, withSite = true) {
  const url = safeUrl(p.sourceUrl);
  const where = url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(new URL(url).hostname.replace(/^www\./, ''))} ↗</a>` : '';
  return `<li class="proof">
    ${p.method === 'llm' ? '<span class="pill edition" title="Read by the AI from the description, checked against it">AI</span>' : '<span class="pill site" title="Read from a fixed spot on the page">page</span>'}
    ${withSite && p.site ? `<span class="pill site">${esc(siteLabel(p.site))}</span>` : ''}
    “${esc(String(p.supportingText).slice(0, 160))}${String(p.supportingText).length > 160 ? '…' : ''}”
    <span class="muted">— ${where} edition ${esc(p.version)} · <a href="#/book/${Number(p.documentId)}">cleaned page</a></span>
  </li>`;
}

function recordHead(kicker, title, extra = '') {
  return `<button class="back link-btn" type="button" data-back>← Back</button>
    <header class="record-head"><span class="small-caps kicker">${esc(kicker)}</span><h1 tabindex="-1" id="record-title">${esc(title)}</h1>${extra}</header>`;
}

function bookRecordHtml(b) {
  const facts = (s) =>
    [
      s.wordCount && `<dt>Words</dt><dd>${fmtNum(s.wordCount)}</dd>`,
      s.readingEase != null && `<dt>Reading ease</dt><dd>${esc(s.readingEase)}</dd>`,
      s.callNumber && `<dt>Call number</dt><dd>${esc(s.callNumber)}</dd>`,
      s.price != null && `<dt>Price</dt><dd>${esc(new Intl.NumberFormat('en-GB', { style: 'currency', currency: s.currency || 'GBP' }).format(s.price))}</dd>`,
      s.rating && `<dt>Rating</dt><dd>${stars(s.rating)}</dd>`,
      s.inStock != null && `<dt>In stock</dt><dd>${fmtNum(s.inStock)}</dd>`,
      s.upc && `<dt>UPC</dt><dd>${esc(s.upc)}</dd>`,
    ]
      .filter(Boolean)
      .join('');
  const byKind = Object.keys(KIND_LABELS)
    .map((kind) => [kind, b.subjects.filter((s) => s.kind === kind)])
    .filter(([, list]) => list.length);
  return `
    ${recordHead('Book record', b.title, `<div class="byline">${b.authors.length ? `by ${b.authors.map((a) => `<a href="#/record/authors/${a.id}">${esc(a.name)}</a>`).join(', ')}` : 'author not given on the page'}</div>
      <p class="on-wood-muted">Found on ${b.sources.length} page${b.sources.length === 1 ? '' : 's'}${b.sources.length > 1 ? ' — merged into this one record' : ''}.</p>`)}
    <div class="record-grid">
      <section class="panel">
        <h2>Where this book was found</h2>
        ${b.sources
          .map((s) => {
            const url = safeUrl(s.sourceUrl);
            return `<div class="source-card">
              <div class="cite-head"><span class="pill site">${esc(siteLabel(s.site))}</span> <strong>“${esc(s.titleOnPage)}”</strong> <span class="muted">edition ${esc(s.version)}</span></div>
              ${facts(s) ? `<dl class="details paper-details">${facts(s)}</dl>` : ''}
              <div class="cite-links">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open the source page ↗</a>` : ''}
                <a href="#/book/${Number(s.documentId)}">See the cleaned page</a></div>
            </div>`;
          })
          .join('')}
      </section>
      <section class="panel">
        <h2>Author${b.authors.length === 1 ? '' : 's'}</h2>
        ${b.authors.length
          ? b.authors
              .map(
                (a) => `<h3 class="rel-title"><a href="#/record/authors/${a.id}">${esc(a.name)}</a>
                  ${a.birthYear || a.deathYear ? `<span class="muted">(${esc(a.birthYear ?? '?')}–${esc(a.deathYear ?? '?')})</span>` : ''}</h3>
                  <ul class="proofs">${a.sources.map((p) => proofLine(p, false)).join('')}</ul>`
              )
              .join('')
          : '<p class="muted">This page does not name an author.</p>'}
        <h2 style="margin-top:18px">Subjects</h2>
        ${byKind.length
          ? byKind
              .map(
                ([kind, list]) => `<h3 class="rel-title">${esc(KIND_LABELS[kind])}</h3>
                  <ul class="subject-list">${list
                    .map((s) => `<li><a href="#/record/subjects/${s.id}">${esc(s.name)}</a>
                      ${s.sources.some((p) => p.method === 'llm') ? `<ul class="proofs">${s.sources.map((p) => proofLine(p, false)).join('')}</ul>` : ''}</li>`)
                    .join('')}</ul>`
              )
              .join('')
          : '<p class="muted">No subjects on these pages.</p>'}
      </section>
    </div>`;
}

function authorRecordHtml(a) {
  const years = a.birthYear || a.deathYear ? `${a.birthYear ?? '?'}–${a.deathYear ?? '?'}` : '';
  return `
    ${recordHead('Author record', a.name, `${years ? `<div class="byline">${esc(years)}</div>` : ''}
      <p class="on-wood-muted">${a.books.length} book${a.books.length === 1 ? '' : 's'} in our records.</p>`)}
    <div class="record-grid">
      <section class="panel">
        <h2>Written on the pages as</h2>
        <ul class="written-as">${a.writtenAs.map((w) => `<li>“${esc(w)}”</li>`).join('')}</ul>
        ${a.aliases.length ? `<p class="muted">Merged spellings (aliases): ${esc(a.aliases.join(' · '))}</p>` : ''}
        <p class="muted small-note">Same person when the name matches in any order (“Austen, Jane” = “Jane Austen”), or — inside the same book — when the surname matches and the first names fit (“M.” = “Mikhail”).</p>
      </section>
      <section class="panel">
        <h2>Books</h2>
        ${a.books
          .map(
            (b) => `<h3 class="rel-title"><a href="#/record/books/${b.id}">${esc(b.title)}</a>
              ${b.sites.map((s) => `<span class="pill site">${esc(siteLabel(s))}</span>`).join(' ')}</h3>
              <ul class="proofs">${b.sources.map((p) => proofLine(p, false)).join('')}</ul>`
          )
          .join('')}
      </section>
    </div>`;
}

function subjectRecordHtml(s) {
  return `
    ${recordHead(`${KIND_LABELS[s.kind] || s.kind} record`, s.name, `<p class="on-wood-muted">${s.bookCount} book${s.bookCount === 1 ? '' : 's'}.</p>`)}
    <section class="panel">
      <h2>Books</h2>
      ${s.books
        .map(
          (b) => `<h3 class="rel-title"><a href="#/record/books/${b.id}">${esc(b.title)}</a></h3>
            <ul class="proofs">${b.sources.map((p) => proofLine(p, false)).join('')}</ul>`
        )
        .join('')}
    </section>`;
}

async function showRecord(type, id, alive) {
  document.title = 'Record · The Reading Room';
  view.innerHTML = `<div class="skeleton skeleton-line" style="width:40%"></div><div class="skeleton" style="height:280px;margin-top:16px"></div>`;
  if (!RECORD_TYPES[type] || !Number.isInteger(id) || id < 1) {
    view.innerHTML = messageBox('No such record', 'This record does not exist.', true);
    return;
  }
  try {
    const record = await api(`/entities/${type}/${id}`);
    if (!alive()) return;
    document.title = `${record.title || record.name} · Records · The Reading Room`;
    view.innerHTML = type === 'books' ? bookRecordHtml(record) : type === 'authors' ? authorRecordHtml(record) : subjectRecordHtml(record);
    document.getElementById('record-title')?.focus({ preventScroll: true });
  } catch (err) {
    if (!alive()) return;
    view.innerHTML = messageBox('This record could not be opened', err.message, true);
  }
}

// "← Back" on record pages: to the previous screen, or to the records list if there is none.
document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-back]')) return;
  if (window.history.length > 1) window.history.back();
  else location.hash = '#/records/books';
});
