/**
 * A tiny fixed-window rate limiter for abuse prevention on sign-in and the public apply
 * endpoint (R32 login abuse prevention, R03/§9 scoped rate limit). In-memory only; a real
 * deployment uses the shared distributed limiter. It never blocks a legitimate application —
 * callers translate a block into a 429 (retryable), never a lost submission.
 */
export interface RateLimiterOptions {
  max: number;
  windowMs: number;
  now?: () => number;
}

export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private readonly max: number;
  private readonly windowMs: number;
  private readonly now: () => number;

  constructor(options: RateLimiterOptions) {
    this.max = options.max;
    this.windowMs = options.windowMs;
    this.now = options.now ?? Date.now;
  }

  /** Returns true when the action is allowed; records the hit. */
  allow(key: string): boolean {
    const t = this.now();
    const entry = this.hits.get(key);
    if (!entry || t >= entry.resetAt) {
      this.hits.set(key, { count: 1, resetAt: t + this.windowMs });
      return true;
    }
    if (entry.count >= this.max) return false;
    entry.count += 1;
    return true;
  }
}
