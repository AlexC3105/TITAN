import { buildContext, snapshotDataId, snapshotIdOf } from '@shared/assistant/context.ts'
import { fallbackSelection, renderBriefing, type BriefingView } from '@shared/assistant/render.ts'
import type { BriefingRequest } from '@shared/assistant/contract.ts'
import type { IntelligenceSnapshot } from '@shared/intelligence/readApi.ts'
import { intelligenceReadApi } from '@/services/intelligence'

// Browser side of the optional local assistant. Talks only to TITAN's own
// same-origin API. When local AI is off or unavailable, the same deterministic
// renderer produces a clearly labelled briefing without any model.

export interface AssistantStatus {
  available: boolean
  modelInstalled: boolean
  ready: boolean
  model: string
  version: string | null
}

export async function fetchAssistantStatus(signal?: AbortSignal): Promise<AssistantStatus | null> {
  try {
    const r = await fetch('/api/v1/assistant/status', { signal })
    return r.ok ? ((await r.json()) as AssistantStatus) : null
  } catch {
    return null
  }
}

export interface BriefingResult {
  view: BriefingView
  /** Data identifier of the snapshot the briefing was built from (evaluation times excluded). */
  dataId: string
}

export type BriefingOutcome = { ok: true; result: BriefingResult } | { ok: false; message: string; cancelled?: boolean }

export function currentSnapshot(): IntelligenceSnapshot {
  return intelligenceReadApi().getSnapshot()
}

/** Deterministic briefing without any model (local AI off, or nothing to ask). */
export function deterministicBriefing(snapshot: IntelligenceSnapshot, request: BriefingRequest, reason: string): BriefingOutcome {
  const ctx = buildContext(snapshot)
  if (!ctx.ok) return { ok: false, message: ctx.reason === 'mixed-provenance' ? 'Data is switching between live and demonstration. Try again in a moment.' : ctx.reason === 'inconsistent-snapshot' ? 'The assessments failed TITAN’s consistency checks, so no briefing was made.' : 'The current assessments could not be read.' }
  return { ok: true, result: { view: renderBriefing(ctx.context, fallbackSelection(ctx.context, request), 'fallback', { fallbackReason: reason }), dataId: snapshotDataId(snapshot) } }
}

export async function requestBriefing(snapshot: IntelligenceSnapshot, request: BriefingRequest, signal: AbortSignal): Promise<BriefingOutcome> {
  let res: Response
  try {
    res = await fetch('/api/v1/assistant/briefing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request, snapshot }),
      signal,
    })
  } catch {
    if (signal.aborted) return { ok: false, message: 'Cancelled.', cancelled: true }
    return deterministicBriefing(snapshot, request, 'The local API could not be reached.')
  }
  const body = (await res.json().catch(() => null)) as { briefing?: BriefingView; message?: string } | null
  if (!res.ok || !body?.briefing) return { ok: false, message: body?.message ?? 'The briefing could not be generated.' }
  // Integrity: the briefing must describe exactly the snapshot that was sent.
  if (body.briefing.snapshotId !== snapshotIdOf(snapshot)) return deterministicBriefing(snapshot, request, 'The briefing did not match the data it was asked about and was discarded.')
  return { ok: true, result: { view: body.briefing, dataId: snapshotDataId(snapshot) } }
}
