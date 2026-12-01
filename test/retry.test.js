// Tests for retries with exponential backoff, using a fake website and a fake clock.
const test = require('node:test');
const assert = require('node:assert');
const { fetchWithRetry, parseRetryAfter, FetchFailedError } = require('../src/retry');

// A fake website that gives the answers in `responses`, one per try.
function fakeSite(responses) {
  let i = 0;
  return async () => {
    const r = responses[i++];
    if (r instanceof Error) throw r;
    return { html: '', contentType: 'text/html', retryAfter: null, ...r };
  };
}

function fakeSleep() {
  const waits = [];
  const sleep = async (ms) => waits.push(ms);
  return { sleep, waits };
}

test('503 then 200: retries once and succeeds', async () => {
  const { sleep, waits } = fakeSleep();
  const res = await fetchWithRetry('u', fakeSite([{ status: 503 }, { status: 200 }]), { sleep });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.attempts, 2);
  assert.deepStrictEqual(waits, [1000]);
});

test('waits double each time: 1s, 2s', async () => {
  const { sleep, waits } = fakeSleep();
  await fetchWithRetry('u', fakeSite([{ status: 503 }, { status: 503 }, { status: 200 }]), { sleep });
  assert.deepStrictEqual(waits, [1000, 2000]);
});

test('honors Retry-After from a 429 answer', async () => {
  const { sleep, waits } = fakeSleep();
  await fetchWithRetry('u', fakeSite([{ status: 429, retryAfter: '7' }, { status: 200 }]), { sleep });
  assert.deepStrictEqual(waits, [7000]);
});

test('timeout and connection errors are retried', async () => {
  const { sleep } = fakeSleep();
  const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
  const refused = Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  const res = await fetchWithRetry('u', fakeSite([timeout, refused, { status: 200 }]), { sleep });
  assert.strictEqual(res.status, 200);
});

test('gives up after maxAttempts with the last error', async () => {
  const { sleep } = fakeSleep();
  await assert.rejects(
    fetchWithRetry('u', fakeSite([{ status: 503 }, { status: 503 }, { status: 503 }]), { sleep, maxAttempts: 3 }),
    (err) => err instanceof FetchFailedError && err.attempts === 3 && err.message === 'HTTP 503'
  );
});

test('404 is a final answer, not retried', async () => {
  const { sleep, waits } = fakeSleep();
  const res = await fetchWithRetry('u', fakeSite([{ status: 404 }]), { sleep });
  assert.strictEqual(res.status, 404);
  assert.deepStrictEqual(waits, []);
});

test('parseRetryAfter understands seconds and dates', () => {
  assert.strictEqual(parseRetryAfter('10'), 10000);
  assert.strictEqual(parseRetryAfter(new Date(5000).toUTCString(), 0), 5000);
  assert.strictEqual(parseRetryAfter(null), null);
});
