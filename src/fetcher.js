// Downloads one web page with a plain HTTP request (no browser).
const config = require('./config');

async function fetchPage(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': config.userAgent }, // tells the site who we are
  });
  const html = await response.text();
  return { status: response.status, html };
}

module.exports = { fetchPage };
