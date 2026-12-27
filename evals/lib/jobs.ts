/** Runs the jobs of an eval side by side, and tells why one failed. */

/** Does `work` for each of `jobs`, at most `concurrency` at a time, and keeps their order. */
export async function inParallel<T, R>(
  jobs: readonly T[],
  concurrency: number,
  work: (job: T, i: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(jobs.length);
  const waiting = jobs.entries();
  const run = async () => {
    for (const [i, job] of waiting) results[i] = await work(job, i);
  };
  await Promise.all(Array.from({ length: concurrency }, run));
  return results;
}

/** What went wrong, on one line. */
export const reasonOf = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 300);
