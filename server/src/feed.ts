import type { UpstreamFailure } from './upstream.ts'

/** Outcome of building one feed payload from its upstream(s). */
export type Built<T> =
  | { ok: true; data: T; sourceTime: string | null; notes?: string[]; invalidRecords?: number }
  | { ok: false; kind: UpstreamFailure; retryAfterMs?: number; host?: string }

export function hostOf(url: string): string {
  return new URL(url).hostname
}
