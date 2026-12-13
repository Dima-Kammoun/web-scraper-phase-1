// Practice for the job queue: puts 2 jobs in the waiting line, then shows the "failed-jobs" box.
//   npm run try-queue
// Start the worker first (npm run worker) in another window to see the jobs being done.
const { addJob, getQueue, closeQueue, FAILED_JOBS } = require('../src/queue');

async function main() {
  // 1. A job that works.
  const ok = await addJob('hello', { title: 'The Italian' });
  console.log(`Added job ${ok.slice(0, 8)}: say hello to "The Italian"`);

  // 2. A job that fails on purpose: it will be tried 3 times, then moved to "failed-jobs".
  const bad = await addJob('hello', { title: 'The Broken Book', fail: true });
  console.log(`Added job ${bad.slice(0, 8)}: "The Broken Book" (fails on purpose)`);

  // 3. What is in the box of failed jobs right now?
  const queue = await getQueue();
  const failed = await queue.findJobs(FAILED_JOBS);
  console.log(`\nJobs in the "${FAILED_JOBS}" box right now: ${failed.length}`);
  for (const job of failed) {
    console.log(`  - ${job.id.slice(0, 8)} ${JSON.stringify(job.data)}`);
  }
  console.log('(The new failing job arrives there after about 10 seconds: run this again to see it.)');

  await closeQueue();
}

main().catch(async (err) => {
  console.error('Queue test failed:', err.message);
  await closeQueue();
  process.exit(1);
});
