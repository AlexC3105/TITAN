import { useId, useState, type ReactNode } from 'react'
import type { Assessment, AssessmentLevel, AssessmentMode, Evidence } from '@shared/intelligence/types.ts'
import { ago } from '@/services/feeds/health'
import { formatTime } from '@/utils/format'

// Assessment display. Every level is shown as a word and a shape, never by
// colour alone.

const LEVEL: Record<AssessmentLevel, { label: string; tone: string; ring: string }> = {
  unknown: { label: 'Unknown', tone: 'text-slate-200', ring: 'border-slate-400' },
  low: { label: 'Low', tone: 'text-confidence-high', ring: 'border-confidence-high' },
  elevated: { label: 'Elevated', tone: 'text-confidence-medium', ring: 'border-confidence-medium' },
  high: { label: 'High', tone: 'text-confidence-low', ring: 'border-confidence-low' },
}

/** Distinct shapes: open circle (unknown), filled circle (low), triangle (elevated), diamond (high). */
function LevelShape({ level }: { level: AssessmentLevel }) {
  const common = { width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': true as const, className: LEVEL[level].tone }
  if (level === 'unknown') return <svg {...common}><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2 1.5" /></svg>
  if (level === 'low') return <svg {...common}><circle cx="6" cy="6" r="4.5" fill="currentColor" /></svg>
  if (level === 'elevated') return <svg {...common}><path d="M6 1 L11 11 L1 11 Z" fill="currentColor" /></svg>
  return <svg {...common}><path d="M6 0.5 L11.5 6 L6 11.5 L0.5 6 Z" fill="currentColor" /></svg>
}

export function LevelBadge({ level, large = false }: { level: AssessmentLevel; large?: boolean }) {
  const l = LEVEL[level]
  return (
    <span data-level={level} className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-base-900/60 px-2 py-0.5 font-semibold ${l.ring} ${large ? 'text-sm' : 'text-xs'}`}>
      <LevelShape level={level} />
      <span className={l.tone}>{l.label}</span>
    </span>
  )
}

const MODE_LABEL: Record<AssessmentMode, string> = {
  current: 'Current conditions',
  forecast: 'Forecast exposure',
  demonstration: 'Demonstration sample',
  hypothetical: 'Hypothetical',
}

export function ModeChip({ mode }: { mode: AssessmentMode }) {
  const tone = mode === 'hypothetical' ? 'border-amber-300/60 text-amber-200' : mode === 'demonstration' ? 'border-fuchsia-300/60 text-fuchsia-200' : mode === 'forecast' ? 'border-sky-300/60 text-sky-200' : 'border-base-600 text-slate-200'
  return <span data-mode={mode} className={`rounded-md border px-1.5 py-0.5 text-xs ${tone}`}>{MODE_LABEL[mode]}</span>
}

export function CompletenessChip({ a }: { a: Assessment }) {
  const c = a.completeness
  const text = c.status === 'complete' ? 'Data complete' : c.status === 'partial' ? `Data partial: ${c.usable} of ${c.required} inputs usable` : 'Data insufficient'
  return <span data-completeness={c.status} className={`text-xs ${c.status === 'complete' ? 'text-slate-300' : 'text-confidence-medium'}`}>{text}</span>
}

const KIND_LABEL: Record<Evidence['kind'], string> = {
  'official-advisory': 'Official advisory',
  'official-forecast': 'Official forecast',
  'official-observation': 'Official observation',
  derived: 'Derived by TITAN',
  hypothetical: 'Hypothetical',
}

function EvidenceItem({ e, now }: { e: Evidence; now: number }) {
  return (
    <li className="rounded-md border border-base-700/50 bg-base-900/40 p-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-slate-100">{e.label}</span>
        <span className="text-xs text-slate-300">{KIND_LABEL[e.kind]}</span>
      </div>
      <div className="mt-0.5 text-xs text-slate-400">
        {e.attribution}
        {e.productTime && ` · product time ${formatTime(e.productTime)} (${ago(Date.parse(e.productTime), now)})`}
        {e.retrievedAt && ` · retrieved ${ago(Date.parse(e.retrievedAt), now)}`}
        {e.servedFrom === 'stale-cache' && ' · cached copy after a failed refresh'}
      </div>
      {e.detail && <div className="mt-0.5 break-words font-mono text-xs text-slate-300">{e.detail}</div>}
    </li>
  )
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <div className="mt-3">
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-300">
        {title}
        {count !== undefined && <span className="ml-1 font-normal normal-case tracking-normal text-slate-400">({count})</span>}
      </h4>
      {children}
    </div>
  )
}

/**
 * Long lists show their first items and a button for the rest. The total is
 * always in the section heading, so nothing is hidden without saying so.
 */
export function Collapsible<T>({ items, limit = 3, render, className, what }: { items: readonly T[]; limit?: number; render: (item: T) => ReactNode; className: string; what: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const extra = items.length - limit
  const shown = open || extra <= 1 ? items : items.slice(0, limit)
  return (
    <>
      <ul id={id} className={className}>
        {shown.map(render)}
      </ul>
      {extra > 1 && (
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)} className="mt-1 rounded px-1 text-xs text-signal hover:underline">
          {open ? `Show fewer ${what}` : `Show all ${items.length} ${what}`}
        </button>
      )}
    </>
  )
}

const DOMAIN_TITLE = { weather: 'Regional weather exposure', coastal: 'Coastal exposure', aviation: 'Aviation weather exposure' } as const

export function AssessmentCard({ a, now, compact = false }: { a: Assessment; now: number; compact?: boolean }) {
  return (
    <section data-domain={a.domain} id={compact ? undefined : `assessment-${a.domain}`} className="min-w-0 scroll-mt-4 rounded-xl border border-base-700/60 bg-base-850/60 p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-100">{DOMAIN_TITLE[a.domain]}</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {a.scope.regionName} · evaluated {formatTime(a.evaluatedAt)} · {a.ruleSetVersion}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ModeChip mode={a.mode} />
          <LevelBadge level={a.level} large />
        </div>
      </header>
      <p className="mt-2 text-sm leading-relaxed text-slate-200">{a.rationale}</p>
      <CompletenessChip a={a} />

      {a.triggeredRules.filter((r) => r.level !== 'low').length > 0 && (
        <Section title="Rules that fired">
          <ul className="space-y-1 text-xs text-slate-200">
            {a.triggeredRules
              .filter((r) => r.level !== 'low')
              .map((r) => (
                <li key={`${r.ruleId}-${r.summary}`} className="flex items-start gap-2">
                  <LevelBadge level={r.level} />
                  <span>
                    <span className="font-mono text-slate-300">{r.ruleId}</span> {r.summary}
                    {r.basis === 'forecast' && <span className="text-sky-300"> (forecast)</span>}
                  </span>
                </li>
              ))}
          </ul>
        </Section>
      )}

      {a.children && (
        <Section title="Airports">
          <ul className={`grid gap-1.5 ${compact ? '' : '2xl:grid-cols-2'}`}>
            {a.children.map((c) => (
              <li key={c.scope.airportIcao} className="flex items-center justify-between gap-2 rounded-md border border-base-700/50 bg-base-900/40 px-2 py-1 text-xs">
                <span>
                  <span className="font-mono text-slate-100">{c.scope.airportIcao}</span>{' '}
                  <span className="text-slate-400">{c.scope.airportName}</span>
                </span>
                <LevelBadge level={c.level} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {!compact && a.evidence.length > 0 && (
        <Section title="Evidence" count={a.evidence.length}>
          <Collapsible items={a.evidence} limit={4} what="evidence items" className="space-y-1.5" render={(e) => <EvidenceItem key={`${e.sourceId}-${e.ref}`} e={e} now={now} />} />
        </Section>
      )}

      {!compact && a.context.length > 0 && (
        <Section title="Context (does not change the level)" count={a.context.length}>
          <Collapsible items={a.context} limit={2} what="context items" className="space-y-1.5" render={(e) => <EvidenceItem key={`${e.sourceId}-${e.ref}`} e={e} now={now} />} />
        </Section>
      )}

      {a.completeness.missing.length > 0 && (
        <Section title="Missing, stale or invalid inputs" count={a.completeness.missing.length}>
          <Collapsible
            items={a.completeness.missing}
            limit={3}
            what="inputs"
            className="list-outside list-disc space-y-0.5 pl-4 text-xs text-slate-300"
            render={(m) => (
              <li key={`${m.input}-${m.reason}`}>
                {m.input}: {m.reason.replaceAll('-', ' ')}. {m.detail}
              </li>
            )}
          />
        </Section>
      )}

      {!compact && a.considerations.length > 0 && (
        <Section title="Things to review">
          <ul className="list-outside list-disc space-y-0.5 pl-4 text-xs text-slate-300">
            {a.considerations.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </Section>
      )}

      {!compact && (
        <details className="mt-3 text-xs text-slate-400">
          <summary className="cursor-pointer text-slate-300">Limitations ({a.limitations.length})</summary>
          <ul className="mt-1 list-outside list-disc space-y-0.5 pl-4">
            {a.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
