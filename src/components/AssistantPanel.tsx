import { useEffect, useRef, useState } from 'react'
import { Panel } from '@/components/Panel'
import { LevelBadge } from '@/components/AssessmentCard'
import { currentSnapshot, deterministicBriefing, fetchAssistantStatus, requestBriefing, type AssistantStatus, type BriefingResult } from '@/services/assistant'
import { snapshotDataId } from '@shared/assistant/context.ts'
import type { BriefingRequest, RequestType } from '@shared/assistant/contract.ts'
import type { AssessmentDomain, AssessmentLevel } from '@shared/intelligence/types.ts'
import { useAssessments } from '@/services/intelligence'
import { ago } from '@/services/feeds/health'
import { formatTime } from '@/utils/format'

// Optional local AI briefing. Off by default and never persisted: it is
// enabled only by the user in this session. Without it, TITAN still produces a
// deterministic briefing. Every sentence shown is rendered from the validated
// snapshot; the model only selects and orders.

const REQUESTS: { type: RequestType; label: string }[] = [
  { type: 'summarize-region', label: 'Summarize regional conditions' },
  { type: 'explain-domain', label: 'Explain one domain assessment' },
  { type: 'key-evidence', label: 'Most relevant supporting evidence' },
  { type: 'prioritize-considerations', label: 'Prioritize things to review' },
  { type: 'explain-gaps', label: 'Explain missing or stale data' },
]
const DOMAINS: { id: AssessmentDomain; label: string }[] = [
  { id: 'weather', label: 'Regional weather' },
  { id: 'coastal', label: 'Coastal' },
  { id: 'aviation', label: 'Aviation weather' },
]

type Phase = 'idle' | 'checking' | 'running'

/** One clearly named state for the assistant at any moment. */
type AiState = 'off' | 'checking' | 'unavailable' | 'not-installed' | 'ready'

const STATE_STYLE: Record<AiState, { label: string; tone: string }> = {
  off: { label: 'AI off', tone: 'border-base-600 text-slate-200' },
  checking: { label: 'Checking', tone: 'border-signal/50 text-signal' },
  unavailable: { label: 'Ollama unavailable', tone: 'border-confidence-medium/60 text-confidence-medium' },
  'not-installed': { label: 'Model not installed', tone: 'border-confidence-medium/60 text-confidence-medium' },
  ready: { label: 'Model available', tone: 'border-confidence-high/60 text-confidence-high' },
}

export function AssistantPanel() {
  const { set } = useAssessments()
  const [aiOn, setAiOn] = useState(false)
  const [status, setStatus] = useState<AssistantStatus | null | undefined>(undefined)
  const [type, setType] = useState<RequestType>('summarize-region')
  const [domain, setDomain] = useState<AssessmentDomain>('weather')
  const [phase, setPhase] = useState<Phase>('idle')
  const [result, setResult] = useState<BriefingResult | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [cancelled, setCancelled] = useState(false)
  const [announce, setAnnounce] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const generateRef = useRef<HTMLButtonElement | null>(null)
  const cancelRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!aiOn) return
    const ctrl = new AbortController()
    setPhase('checking')
    setStatus(undefined)
    void fetchAssistantStatus(ctrl.signal).then((s) => {
      if (!ctrl.signal.aborted) {
        setStatus(s)
        setPhase('idle')
      }
    })
    return () => ctrl.abort()
  }, [aiOn])

  useEffect(() => () => abortRef.current?.abort(), [])
  // Focus follows the only usable control: Cancel while running, then back to Generate.
  const prevPhase = useRef<Phase>('idle')
  useEffect(() => {
    if (phase === 'running') cancelRef.current?.focus()
    else if (prevPhase.current === 'running' && phase === 'idle') generateRef.current?.focus()
    prevPhase.current = phase
  }, [phase])

  const aiState: AiState = !aiOn ? 'off' : phase === 'checking' || status === undefined ? 'checking' : status?.ready ? 'ready' : status?.available ? 'not-installed' : 'unavailable'

  const request: BriefingRequest = type === 'explain-domain' || (type === 'key-evidence' && domain) ? { type, domain } : { type }

  function finish(out: Awaited<ReturnType<typeof requestBriefing>>) {
    if (out.ok) {
      setResult(out.result)
      const v = out.result.view
      setAnnounce(`Briefing ready. ${v.source === 'model' ? `Model-assisted with ${v.model}, validated by TITAN.` : 'Deterministic summary, no model used.'}${v.demonstrationNotice ? ' Demonstration data.' : ''}`)
    } else if (out.cancelled) {
      setCancelled(true)
      setAnnounce('Briefing request cancelled. No briefing was generated.')
    } else {
      setMessage(out.message)
      setAnnounce(out.message)
    }
  }

  async function generate() {
    setMessage(null)
    setResult(null)
    setCancelled(false)
    setAnnounce('')
    const snapshot = currentSnapshot()
    if (!aiOn || !status?.ready) {
      const reason = !aiOn ? 'Local AI is off.' : status === null || !status?.available ? 'The local model is not available.' : 'The configured model is not installed.'
      finish(deterministicBriefing(snapshot, request, reason))
      return
    }
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setPhase('running')
    setAnnounce(`Generating a briefing with ${status.model}.`)
    const out = await requestBriefing(snapshot, request, ctrl.signal)
    setPhase('idle')
    abortRef.current = null
    finish(out)
  }

  function cancel() {
    abortRef.current?.abort()
  }

  const view = result?.view
  const outdated = result ? snapshotDataId(currentSnapshot()) !== result.dataId : false
  const field = 'w-full rounded-lg border border-base-700/60 bg-base-900 px-2.5 py-2 text-sm text-slate-100'

  return (
    <Panel title="Intelligence assistant" subtitle="Optional, local only. It explains TITAN's assessments and never changes them.">
      <div className="space-y-3" data-assistant>
        <label className="flex cursor-pointer items-start justify-between gap-3 text-sm text-slate-200">
          <span>
            Use local AI (Ollama)
            <span className="block text-xs text-slate-400">Off by default. Runs on this computer only. TITAN never downloads a model.</span>
          </span>
          <input type="checkbox" aria-label="Use local AI" checked={aiOn} onChange={(e) => setAiOn(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-signal" />
        </label>

        <div role="status" data-ai-status={aiState === 'off' ? 'off' : aiState === 'checking' ? 'checking' : aiState === 'ready' ? 'ready' : 'unavailable'} data-ai-state={aiState} className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
          <span className={`rounded-md border px-1.5 py-0.5 font-medium ${STATE_STYLE[aiState].tone}`}>{STATE_STYLE[aiState].label}</span>
          <span className="min-w-0 flex-1">
            {aiState === 'off'
              ? 'Briefings use TITAN’s deterministic summary. No model is contacted.'
              : aiState === 'checking'
                ? 'Checking the local model…'
                : aiState === 'ready'
                  ? `${status?.model} through Ollama ${status?.version ?? ''} on this computer.`
                  : aiState === 'not-installed'
                    ? `The model ${status?.model} is not installed. Briefings will use TITAN’s deterministic summary.`
                    : 'Ollama is not running or cannot be reached. Briefings will use TITAN’s deterministic summary.'}
          </span>
        </div>

        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_12rem] lg:max-w-2xl">
          <select aria-label="Briefing request" className={field} value={type} onChange={(e) => setType(e.target.value as RequestType)}>
            {REQUESTS.map((r) => (
              <option key={r.type} value={r.type}>
                {r.label}
              </option>
            ))}
          </select>
          {(type === 'explain-domain' || type === 'key-evidence') && (
            <select aria-label="Domain" className={field} value={domain} onChange={(e) => setDomain(e.target.value as AssessmentDomain)}>
              {DOMAINS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button ref={generateRef} onClick={() => void generate()} disabled={phase !== 'idle'} className="min-w-[10rem] flex-1 rounded-lg bg-signal px-3 py-2 text-sm font-semibold text-base-950 disabled:opacity-40">
            {phase === 'running' ? 'Generating…' : 'Generate briefing'}
          </button>
          {phase === 'running' && (
            <button ref={cancelRef} onClick={cancel} className="rounded-lg border border-base-600 px-3 py-2 text-sm text-slate-100 hover:bg-base-800">
              Cancel
            </button>
          )}
        </div>

        <p role="status" className="sr-only">
          {announce}
        </p>
        {phase === 'running' && (
          <p data-briefing-state="generating" className="text-xs text-signal">
            Generating with {status?.model}. The model only selects from TITAN’s evidence. Typical time is a few seconds.
          </p>
        )}
        {cancelled && (
          <p data-briefing-state="cancelled" className="rounded-md border border-base-600 px-2 py-1 text-xs text-slate-200">
            Request cancelled. No briefing was generated.
          </p>
        )}
        {message && (
          <p role="alert" className="text-xs text-confidence-medium">
            {message}
          </p>
        )}

        {view && (
          <div data-briefing={view.source} className="space-y-3 rounded-lg border border-base-700/60 bg-base-900/40 p-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={`rounded-md border px-1.5 py-0.5 ${view.source === 'model' ? 'border-signal/60 text-signal' : 'border-base-600 text-slate-200'}`}>
                {view.source === 'model' ? `Model-assisted (${view.model}), validated` : 'Deterministic summary (no model)'}
              </span>
              {view.mode === 'demonstration' && <span className="rounded-md border border-fuchsia-300/60 px-1.5 py-0.5 text-fuchsia-200">Historical demonstration</span>}
              {outdated && <span data-briefing-outdated className="rounded-md border border-confidence-medium/60 px-1.5 py-0.5 text-confidence-medium">Outdated snapshot</span>}
              <span className="text-slate-400">
                Snapshot evaluated {formatTime(view.evaluatedAt)} · {view.ruleSetVersion}
              </span>
            </div>
            {view.source === 'fallback' && view.fallbackReason && <p className="text-xs text-slate-300">{view.fallbackReason}</p>}
            {view.demonstrationNotice && (
              <p role="note" className="rounded-md border border-fuchsia-300/50 bg-fuchsia-950/40 px-2 py-1 text-xs text-fuchsia-100">
                {view.demonstrationNotice}
              </p>
            )}
            {outdated && <p className="text-xs text-confidence-medium">The data has changed since this briefing. Generate it again for the latest assessments.</p>}

            <ul className="flex flex-wrap gap-2">
              {view.domains.map((d) => (
                <li key={d.domain} className="flex items-center gap-1.5 text-xs text-slate-200">
                  {d.name} <LevelBadge level={d.level.toLowerCase() as AssessmentLevel} />
                </li>
              ))}
            </ul>

            <ul className="space-y-1.5 text-sm text-slate-200">
              {view.statements.map((s, i) => (
                <li key={`${s.category}-${i}`}>
                  {s.text}
                  {s.evidenceIds.length > 0 && <span className="text-xs text-slate-400"> [{s.evidenceIds.join(', ')}]</span>}
                  {s.addedByRules && <span className="ml-1 text-xs text-slate-400">(added by TITAN rules)</span>}
                </li>
              ))}
            </ul>

            {view.evidence.length > 0 && (
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-300">Evidence</h3>
                <ul className="space-y-1 text-xs text-slate-300">
                  {view.evidence.map((e) => (
                    <li key={e.id}>
                      <span className="font-mono text-slate-400">{e.id}</span> {e.label}. {e.source}
                      {e.productTime && `, product time ${formatTime(e.productTime)} (${ago(Date.parse(e.productTime), Date.now())})`}
                      {e.provenance !== 'live' && ` (${e.provenance})`}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {view.considerations.length > 0 && (
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-300">Things to review, in order</h3>
                <ol className="list-inside list-decimal space-y-0.5 text-xs text-slate-300">
                  {view.considerations.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ol>
              </div>
            )}

            <div>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-300">Limitations</h3>
              <ul className="list-outside list-disc space-y-0.5 pl-4 text-xs text-slate-400">
                {view.limitations.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
            <p className="border-t border-base-700/40 pt-2 text-xs text-slate-400">
              {view.source === 'model'
                ? 'Validated means TITAN checked the model’s selection against this snapshot and wrote every sentence itself. '
                : 'Every sentence is written by TITAN from this snapshot. '}
              The snapshot comes from this browser. TITAN checks it for internal consistency but does not re-check it against NOAA.
            </p>
          </div>
        )}
        <p className="text-xs text-slate-400">
          Current levels: weather {set.weather.level}, coastal {set.coastal.level}, aviation {set.aviation.level}. The assistant cannot change them.
        </p>
      </div>
    </Panel>
  )
}
