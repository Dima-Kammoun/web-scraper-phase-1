// The worker: takes jobs from the waiting lines and does them.
//   npm run worker
// Leave it running in its own window. Press Ctrl+C to stop it safely.
// If a job throws an error, pg-boss tries it again later (see src/queue.js for the rules).
// What each kind of job does is in src/jobs.js.
const { getQueue, closeQueue, QUEUES } = require('../src/queue');
const handlers = require('../src/jobs');

// How many jobs of each kind may run at the same time in this worker.
// Embedding: 2 at once keeps Ollama busy without overloading the computer.
const CONCURRENCY = { 'embed-chunk': 2 };

// With thousands of small jobs, print one line every 100 jobs (failures are always printed).
const PRINT_EVERY = { 'embed-chunk': 100 };
const done = {};

async function main() {
  const queue = await getQueue();

  for (const name of QUEUES) {
    done[name] = 0;
    const options = {
      batchSize: 1, // one job per call
      pollingIntervalSeconds: 1, // check the waiting line every second
      includeMetadata: true, // also give us the retry counters
      localConcurrency: CONCURRENCY[name] || 1,
    };
    await queue.work(name, options, async ([job]) => {
      const attempt = job.retryCount + 1;
      const maxAttempts = job.retryLimit + 1;
      try {
        const message = await handlers[name](job.data);
        done[name]++;
        const every = PRINT_EVERY[name] || 1;
        if (done[name] % every === 0 || attempt > 1) {
          const count = every > 1 ? ` (${done[name]} done)` : '';
          console.log(`[${name}] try ${attempt} of ${maxAttempts}: ${message}${count}`);
        }
      } catch (err) {
        const next = attempt < maxAttempts ? 'will try again later' : 'no tries left -> moved to "failed-jobs"';
        console.log(`[${name}] job ${job.id.slice(0, 8)} try ${attempt} of ${maxAttempts} FAILED: ${err.message} (${next})`);
        throw err; // throwing tells pg-boss "this try failed"
      }
    });
  }
  console.log(`Worker started. Waiting for jobs in: ${QUEUES.join(', ')} (Ctrl+C to stop)`);

  process.on('SIGINT', async () => {
    console.log('\nStopping the worker (the current jobs finish first)...');
    await closeQueue();
    process.exit(0);
  });
}

main().catch(async (err) => {
  console.error('Worker could not start:', err.message);
  await closeQueue();
  process.exit(1);
});
