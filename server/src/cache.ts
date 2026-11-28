// In-memory cache for successful upstream results, with three behaviours that
// keep the backend rate-conscious and honest:
// - fresh entries are served until their TTL expires;
// - concurrent requests for the same key share one upstream call;
// - after a failure, the last good entry may be served as a clearly marked
//   stale copy (up to maxStaleMs), and a host that rate-limited us is left
//   alone until its cooldown ends.

export interface CacheEntry {
  body: string
  storedAt: number
  expiresAt: number
}

export const DEFAULT_COOLDOWN_MS = 60_000
export const MAX_ENTRIES = 200

export class FeedCache {
  private readonly entries = new Map<string, CacheEntry>()
  private readonly inflight = new Map<string, Promise<unknown>>()
  private readonly cooldowns = new Map<string, number>()
  private readonly now: () => number

  constructor(now: () => number) {
    this.now = now
  }

  fresh(key: string): CacheEntry | null {
    const e = this.entries.get(key)
    return e && e.expiresAt > this.now() ? e : null
  }

  /** Last good entry, even if expired, as long as it is younger than maxStaleMs. */
  stale(key: string, maxStaleMs: number): CacheEntry | null {
    const e = this.entries.get(key)
    return e && this.now() - e.storedAt <= maxStaleMs ? e : null
  }

  put(key: string, body: string, ttlMs: number): void {
    if (!this.entries.has(key) && this.entries.size >= MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
    this.entries.delete(key)
    const now = this.now()
    this.entries.set(key, { body, storedAt: now, expiresAt: now + ttlMs })
  }

  /** Run `work` once per key at a time; concurrent callers await the same promise. */
  singleFlight<T>(key: string, work: () => Promise<T>): Promise<T> {
    const running = this.inflight.get(key)
    if (running) return running as Promise<T>
    const p = work().finally(() => this.inflight.delete(key))
    this.inflight.set(key, p)
    return p
  }

  coolingDown(host: string): boolean {
    const until = this.cooldowns.get(host)
    return until !== undefined && until > this.now()
  }

  coolDown(host: string, ms = DEFAULT_COOLDOWN_MS): void {
    this.cooldowns.set(host, this.now() + ms)
  }
}
