// Tests for robots.txt checks, using a saved robots.txt file (not the live site).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { RobotsChecker } = require('../src/robots');

const savedRobots = fs.readFileSync(path.join(__dirname, 'fixtures', 'standardebooks-robots.txt'), 'utf8');
const UA = 'BookScraperBot/1.0';

// A fake "fetch" that returns saved text instead of going online.
const noWait = { sleep: async () => {} };

function fakeFetch(status, body) {
  let calls = 0;
  const fn = async () => {
    calls++;
    return { status, body };
  };
  fn.calls = () => calls;
  return fn;
}

test('allows a normal book page', async () => {
  const checker = new RobotsChecker({ userAgent: UA, fetchText: fakeFetch(200, savedRobots) });
  assert.strictEqual(await checker.isAllowed('https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice'), true);
});

test('blocks a page that robots.txt disallows for everyone', async () => {
  const checker = new RobotsChecker({ userAgent: UA, fetchText: fakeFetch(200, savedRobots) });
  assert.strictEqual(await checker.isAllowed('https://standardebooks.org/honeypot'), false);
});

test('rules for other named bots do not apply to us', async () => {
  const checker = new RobotsChecker({ userAgent: UA, fetchText: fakeFetch(200, savedRobots) });
  assert.strictEqual(
    await checker.isAllowed('https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice/downloads/x.epub'),
    true
  );
});

test('missing robots.txt (404) means everything is allowed', async () => {
  const checker = new RobotsChecker({ userAgent: UA, fetchText: fakeFetch(404, 'Not Found') });
  assert.strictEqual(await checker.isAllowed('https://books.toscrape.com/index.html'), true);
});

test('server error on robots.txt means play safe: nothing allowed', async () => {
  const checker = new RobotsChecker({ userAgent: UA, fetchText: fakeFetch(503, ''), retryOptions: noWait });
  assert.strictEqual(await checker.isAllowed('https://example.com/page'), false);
});

test('a short network hiccup on robots.txt is retried instead of blocking the site', async () => {
  let calls = 0;
  const fetchText = async () => {
    calls++;
    if (calls === 1) throw new Error('ECONNRESET');
    return { status: 200, body: 'User-agent: *\nAllow: /' };
  };
  const checker = new RobotsChecker({ userAgent: UA, fetchText, retryOptions: noWait });
  assert.strictEqual(await checker.isAllowed('https://example.com/page'), true);
  assert.strictEqual(calls, 2);
});

test('an unreadable robots.txt is only remembered for a short time', async () => {
  let clock = 0;
  let down = true;
  const fetchText = async () => (down ? { status: 503, body: '' } : { status: 200, body: 'User-agent: *\nAllow: /' });
  const checker = new RobotsChecker({
    userAgent: UA, fetchText, retryOptions: noWait, failureTtlMs: 60000, now: () => clock,
  });
  assert.strictEqual(await checker.isAllowed('https://example.com/a'), false); // site down: play safe
  down = false;
  clock = 30000;
  assert.strictEqual(await checker.isAllowed('https://example.com/a'), false); // still remembered
  clock = 61000;
  assert.strictEqual(await checker.isAllowed('https://example.com/a'), true); // tried again: allowed
});

test('robots.txt is downloaded only once per site', async () => {
  const fetchText = fakeFetch(200, savedRobots);
  const checker = new RobotsChecker({ userAgent: UA, fetchText });
  await checker.isAllowed('https://standardebooks.org/a');
  await checker.isAllowed('https://standardebooks.org/b');
  assert.strictEqual(fetchText.calls(), 1);
});

test('reads Crawl-delay when a site sets one', async () => {
  const checker = new RobotsChecker({ userAgent: UA, fetchText: fakeFetch(200, 'User-agent: *\nCrawl-delay: 5') });
  assert.strictEqual(await checker.crawlDelaySeconds('https://example.com/'), 5);
});
