/**
 * A queue for calls to the phone. Each job waits for the one before it, so a
 * slow "show" can never land after the "hide" that followed it.
 */
export function inOrder(): <T>(job: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (job) => {
    const done = last.then(job);
    last = done.catch(() => {});
    return done;
  };
}
