// Downloads one web page with a plain HTTP request (no browser).
const config = require('./config');

async function fetchPage(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': config.userAgent }, // tells the site who we are
    signal: AbortSignal.timeout(config.requestTimeoutMs), // give up if no answer in time
  });
  const html = await response.text();
  return {
    status: response.status,
    html,
    contentType: response.headers.get('content-type') || '',
    retryAfter: response.headers.get('retry-after'),
  };
}

module.exports = { fetchPage };
