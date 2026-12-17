/**
 * A small circuit breaker. When the primary AI provider keeps failing, skip it
 * for a while instead of making every user wait for a timeout.
 *
 * State lives in the Worker isolate's memory: free, instant, and good enough,
 * because every isolate learns about an outage within a handful of requests.
 */
export interface BreakerOptions {
  window: number;
  minSamples: number;
  failRatio: number;
  coolOffMs: number;
}

export const DEFAULT_BREAKER: BreakerOptions = { window: 50, minSamples: 10, failRatio: 0.2, coolOffMs: 60_000 };

export class CircuitBreaker {
  private results: boolean[] = [];
  private openUntil = 0;

  constructor(private readonly opts: BreakerOptions = DEFAULT_BREAKER) {}

  /** True when the primary should be skipped right now. */
  isOpen(now: number): boolean {
    return now < this.openUntil;
  }

  record(ok: boolean, now: number): void {
    this.results.push(ok);
    if (this.results.length > this.opts.window) this.results.shift();
    if (ok) return;
    const fails = this.results.filter((r) => !r).length;
    if (this.results.length >= this.opts.minSamples && fails / this.results.length >= this.opts.failRatio) {
      this.openUntil = now + this.opts.coolOffMs;
      // Start fresh after the cool-off so one bad minute does not keep it open.
      this.results = [];
    }
  }

  reset(): void {
    this.results = [];
    this.openUntil = 0;
  }
}

export const primaryBreaker = new CircuitBreaker();
