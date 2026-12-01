// A tiny fake website on your own computer, used to DEMONSTRATE failures and versioning.
//   http://localhost:4000/             -> a list page linking to the pages below
//   http://localhost:4000/flaky        -> fails twice (503, then 429 with Retry-After), then works
//   http://localhost:4000/always-fails -> always 503 (ends up in failed_urls)
//   http://localhost:4000/slow         -> answers too slowly (timeout)
//   http://localhost:4000/books/*.html -> book pages from demo-site/ (edit them between crawls)
// Start it with: npm run demo-server
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.DEMO_PORT || 4000);
const BOOKS_DIR = path.join(__dirname, '..', 'demo-site', 'books');
let flakyCalls = 0;

function page(title, body) {
  return `<!doctype html><html><head><title>${title}</title></head><body><nav><a href="/">Home</a></nav><main><h1>${title}</h1>${body}</main><footer>Demo site</footer></body></html>`;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  console.log(new Date().toISOString(), req.method, url.pathname);

  if (url.pathname === '/robots.txt') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('User-agent: *\nAllow: /\n');
  }

  if (url.pathname === '/') {
    const books = fs.existsSync(BOOKS_DIR) ? fs.readdirSync(BOOKS_DIR).filter((f) => f.endsWith('.html')) : [];
    const links = [
      '<li><a href="/flaky">Flaky page (fails twice, then works)</a></li>',
      '<li><a href="/always-fails">Always failing page</a></li>',
      '<li><a href="/slow">Slow page (timeout)</a></li>',
      ...books.map((f) => `<li><a href="/books/${f}">${f.replace('.html', '')}</a></li>`),
    ];
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(page('Demo book list', `<ul>${links.join('')}</ul>`));
  }

  if (url.pathname === '/flaky') {
    flakyCalls++;
    if (flakyCalls % 3 === 1) {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      return res.end('Service Unavailable');
    }
    if (flakyCalls % 3 === 2) {
      res.writeHead(429, { 'Content-Type': 'text/plain', 'Retry-After': '3' });
      return res.end('Too Many Requests');
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(page('Flaky page', '<p>It worked on the third try.</p>'));
  }

  if (url.pathname === '/always-fails') {
    res.writeHead(503, { 'Content-Type': 'text/plain' });
    return res.end('Service Unavailable');
  }

  if (url.pathname === '/slow') {
    return setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(page('Slow page', '<p>Too late.</p>'));
    }, 60000);
  }

  const bookMatch = url.pathname.match(/^\/books\/([\w-]+\.html)$/);
  if (bookMatch && fs.existsSync(path.join(BOOKS_DIR, bookMatch[1]))) {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(fs.readFileSync(path.join(BOOKS_DIR, bookMatch[1])));
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
});

server.listen(PORT, () => console.log(`Demo site running at http://localhost:${PORT}/ (Ctrl+C to stop)`));
