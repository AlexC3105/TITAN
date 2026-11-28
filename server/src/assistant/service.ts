import { buildContext } from '../../../shared/assistant/context.ts'
import { responseSchema, validateRequest, validateSelection } from '../../../shared/assistant/contract.ts'
import { buildMessages } from '../../../shared/assistant/prompt.ts'
import { fallbackSelection, renderBriefing, type BriefingView } from '../../../shared/assistant/render.ts'
import { ASSISTANT_MODEL, ollamaChat, ollamaStatus, type ChatStats } from './ollama.ts'

// Briefing service: validates the request, builds the bounded context, asks the
// local model for a selection, validates it independently, and renders the
// result deterministically. Any failure gives an explicitly labelled
// deterministic fallback. Prompts and raw model output are not stored.

export const ASSISTANT_LIMITS = {
  maxBodyBytes: 96_000,
  minIntervalMs: 2_000,
  maxPerMinute: 12,
  statusCacheMs: 10_000,
} as const

export interface AssistantDeps {
  fetch: typeof fetch
  now: () => number
  model: string
  inFlight: boolean
  recent: number[]
  status: { at: number; value: Awaited<ReturnType<typeof ollamaStatus>> } | null
  /** Chat timeout override for tests. Defaults to OLLAMA_LIMITS.timeoutMs. */
  timeoutMs?: number
}

export function createAssistantDeps(opts: { fetch?: typeof fetch; now?: () => number; model?: string; timeoutMs?: number } = {}): AssistantDeps {
  return { fetch: opts.fetch ?? fetch, now: opts.now ?? Date.now, model: opts.model ?? ASSISTANT_MODEL, inFlight: false, recent: [], status: null, ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) }
}

export async function assistantStatus(deps: AssistantDeps) {
  const now = deps.now()
  if (!deps.status || now - deps.status.at > ASSISTANT_LIMITS.statusCacheMs) deps.status = { at: now, value: await ollamaStatus(deps.fetch, deps.model) }
  return { ...deps.status.value, model: deps.model, ready: deps.status.value.available && deps.status.value.modelInstalled }
}

/** Internal outcome, including diagnostics for the offline evaluation. The HTTP layer returns only `view`. */
export interface BriefingOutcome {
  status: number
  view?: BriefingView
  error?: { code: string; message: string }
  diagnostics?: { rawContent: string | null; rejectReasons: string[]; stats: ChatStats | null; chatFailure: string | null; addedExplanations?: string[] }
}

const FALLBACK_REASON: Record<string, string> = {
  unavailable: 'The local model is not available.',
  timeout: 'The local model did not answer in time.',
  cancelled: 'The request was cancelled.',
  'http-error': 'The local model returned an error.',
  'too-large': 'The local model response was too large.',
  'invalid-envelope': 'The local model response could not be read.',
  'invalid-json': 'The model output was not valid JSON.',
  rejected: 'The model output failed validation and was discarded.',
  'not-installed': 'The configured model is not installed.',
}

const CONTEXT_REFUSAL: Record<string, [number, string]> = {
  'mixed-provenance': [409, 'Data is switching between live and demonstration. Try again in a moment.'],
  'stale-snapshot': [409, 'These assessments are more than 30 minutes old. Wait for the next refresh and try again.'],
  'hypothetical-snapshot': [400, 'Hypothetical results cannot be briefed.'],
  'inconsistent-snapshot': [422, 'The assessments failed TITAN’s consistency checks, so no briefing was made.'],
}

export async function createBriefing(body: unknown, deps: AssistantDeps, signal?: AbortSignal, evalOpts: { seed?: number; temperature?: number } = {}): Promise<BriefingOutcome> {
  if (typeof body !== 'object' || body === null || Array.isArray(body) || Object.keys(body).some((k) => k !== 'request' && k !== 'snapshot')) {
    return { status: 400, error: { code: 'invalid-body', message: 'Expected a request and a snapshot only' } }
  }
  const { request: rawRequest, snapshot } = body as { request?: unknown; snapshot?: unknown }
  const req = validateRequest(rawRequest)
  if (!req.ok) return { status: 400, error: { code: req.reason, message: 'Unsupported briefing request' } }
  const ctx = buildContext(snapshot, { now: deps.now() })
  if (!ctx.ok) {
    const [status, message] = CONTEXT_REFUSAL[ctx.reason] ?? [400, 'The snapshot could not be read.']
    return { status, error: { code: ctx.reason, message } }
  }

  const now = deps.now()
  deps.recent = deps.recent.filter((t) => now - t < 60_000)
  const last = deps.recent.at(-1)
  if (deps.inFlight) return { status: 429, error: { code: 'busy', message: 'A briefing is already being generated' } }
  if ((last !== undefined && now - last < ASSISTANT_LIMITS.minIntervalMs) || deps.recent.length >= ASSISTANT_LIMITS.maxPerMinute) {
    return { status: 429, error: { code: 'rate-limited', message: 'Please wait a moment before requesting another briefing' } }
  }
  deps.recent.push(now)
  deps.inFlight = true
  const context = ctx.context
  const request = req.request
  try {
    const fallback = (reason: string, diag: BriefingOutcome['diagnostics']): BriefingOutcome => ({
      status: 200,
      view: renderBriefing(context, fallbackSelection(context, request), 'fallback', { fallbackReason: FALLBACK_REASON[reason] ?? FALLBACK_REASON.rejected }),
      diagnostics: diag,
    })
    const chat = await ollamaChat(deps.fetch, buildMessages(context, request), responseSchema(context, request), { signal, model: deps.model, ...(deps.timeoutMs ? { timeoutMs: deps.timeoutMs } : {}), ...evalOpts })
    if (!chat.ok) {
      if (chat.reason === 'cancelled') return { status: 499, error: { code: 'cancelled', message: 'Cancelled' } }
      return fallback(chat.reason, { rawContent: null, rejectReasons: [], stats: null, chatFailure: chat.reason })
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(chat.content)
    } catch {
      return fallback('invalid-json', { rawContent: chat.content, rejectReasons: ['invalid-json'], stats: chat.stats, chatFailure: null })
    }
    // Any unexpected failure while checking or rendering a model selection is treated as a rejected response:
    // the user gets the labelled deterministic summary, never an internal error or the model output.
    try {
      const v = validateSelection(parsed, context, request)
      if (!v.ok) return fallback('rejected', { rawContent: chat.content, rejectReasons: v.reasons, stats: chat.stats, chatFailure: null })
      return {
        status: 200,
        view: renderBriefing(context, v.selection, 'model', { model: deps.model, addedExplanations: v.addedExplanations }),
        diagnostics: { rawContent: chat.content, rejectReasons: [], stats: chat.stats, chatFailure: null, addedExplanations: v.addedExplanations },
      }
    } catch {
      return fallback('rejected', { rawContent: chat.content, rejectReasons: ['validation-error'], stats: chat.stats, chatFailure: null })
    }
  } finally {
    deps.inFlight = false
  }
}
