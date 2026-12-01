// Tests for the per-website speed limit, using a fake clock (no real waiting).
const test = require('node:test');
const assert = require('node:assert');
const { RateLimiter } = require('../src/rateLimiter');

function fakeClock() {
  let time = 0;
  const waits = [];
  return {
    now: () => time,
    sleep: async (ms) => {
      waits.push(ms);
      time += ms;
    },
    advance: (ms) => (time += ms),
    waits,
  };
}

test('first visit to a site does not wait', async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter({ defaultDelayMs: 1000, now: clock.now, sleep: clock.sleep });
  await limiter.wait('https://librivox.org/a');
  assert.deepStrictEqual(clock.waits, []);
});

test('second visit to the same site waits the rest of the second', async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter({ defaultDelayMs: 1000, now: clock.now, sleep: clock.sleep });
  await limiter.wait('https://librivox.org/a');
  clock.advance(300);
  await limiter.wait('https://librivox.org/b');
  assert.deepStrictEqual(clock.waits, [700]);
});

test('different sites do not wait for each other', async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter({ defaultDelayMs: 1000, now: clock.now, sleep: clock.sleep });
  await limiter.wait('https://librivox.org/a');
  await limiter.wait('https://books.toscrape.com/a');
  assert.deepStrictEqual(clock.waits, []);
});

test('a longer delay (from Crawl-delay) is respected', async () => {
  const clock = fakeClock();
  const limiter = new RateLimiter({ defaultDelayMs: 1000, now: clock.now, sleep: clock.sleep });
  await limiter.wait('https://example.com/a', 5000);
  await limiter.wait('https://example.com/b', 5000);
  assert.deepStrictEqual(clock.waits, [5000]);
});
