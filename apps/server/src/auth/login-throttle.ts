type Entry = { failures: number; resetAt: number };

/**
 * Counts failed sign-ins per account across all addresses, so rotating IPs (or a spoofed
 * X-Forwarded-For) does not buy more guesses. Only failures count: a correct password still works
 * for the owner unless the account is already under attack. Kept in memory per instance.
 */
export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly maxFailures = 10,
    private readonly windowMs = 15 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Seconds until the account may try again, or null when it may try now. */
  retryAfter(account: string): number | null {
    const entry = this.entries.get(account);
    if (!entry) return null;
    if (entry.resetAt <= this.now()) {
      this.entries.delete(account);
      return null;
    }
    return entry.failures >= this.maxFailures ? Math.ceil((entry.resetAt - this.now()) / 1000) : null;
  }

  fail(account: string): void {
    const current = this.entries.get(account);
    const live =
      current && current.resetAt > this.now() ? current : { failures: 0, resetAt: this.now() + this.windowMs };
    live.failures += 1;
    this.entries.delete(account);
    this.entries.set(account, live);
    if (this.entries.size > 50_000) this.prune();
  }

  succeed(account: string): void {
    this.entries.delete(account);
  }

  private prune() {
    const now = this.now();
    for (const [account, entry] of this.entries) if (entry.resetAt <= now) this.entries.delete(account);
    // Still too many live entries: drop the oldest, which Map iteration order gives first.
    for (const account of this.entries.keys()) {
      if (this.entries.size <= 40_000) break;
      this.entries.delete(account);
    }
  }
}
