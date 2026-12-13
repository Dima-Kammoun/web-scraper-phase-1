// The worker: takes jobs from the waiting line and does them, one at a time.
//   npm run worker
// Leave it running in its own window. Press Ctrl+C to stop it safely.
// If a job throws an error, pg-boss tries it again later (see src/queue.js for the rules).
const { getQueue, closeQueue, QUEUES } = require('../src/queue');

// What to do for each kind of job. Phase 2 adds real work here (chunk, embed, extract...).
const handlers = {
  // A practice job: says hello to a book. If data.fail is true, it fails on purpose,
  // so we can watch the retries and the "failed-jobs" box working.
  hello: async (data) => {
    if (data.fail) throw new Error(`"${data.title}" failed on purpose (test job)`);
    console.log(`Hello, ${data.title}!`);
  },
};

async function main() {
  const queue = await getQueue();

  for (const name of QUEUES) {
    // batchSize 1 = one job at a time. includeMetadata = also give us the retry counters.
    await queue.work(name, { batchSize: 1, pollingIntervalSeconds: 1, includeMetadata: true }, async ([job]) => {
      const attempt = job.retryCount + 1;
      const maxAttempts = job.retryLimit + 1;
      console.log(`[${name}] job ${job.id.slice(0, 8)}: try ${attempt} of ${maxAttempts}`);
      try {
        await handlers[name](job.data);
      } catch (err) {
        const next = attempt < maxAttempts ? 'will try again later' : 'no tries left -> moved to "failed-jobs"';
        console.log(`[${name}] job ${job.id.slice(0, 8)} FAILED: ${err.message} (${next})`);
        throw err; // throwing tells pg-boss "this try failed"
      }
    });
  }
  console.log(`Worker started. Waiting for jobs in: ${QUEUES.join(', ')} (Ctrl+C to stop)`);

  process.on('SIGINT', async () => {
    console.log('\nStopping the worker (the current job finishes first)...');
    await closeQueue();
    process.exit(0);
  });
}

main().catch(async (err) => {
  console.error('Worker could not start:', err.message);
  await closeQueue();
  process.exit(1);
});
