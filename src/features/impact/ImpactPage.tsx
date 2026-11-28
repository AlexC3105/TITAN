import { useRef, useState, type KeyboardEvent } from 'react'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { AssessmentCard, LevelBadge, ModeChip } from '@/components/AssessmentCard'
import { AssistantPanel } from '@/components/AssistantPanel'
import { useAssessments } from '@/services/intelligence'
import { useScenarioStore } from '@/stores/useScenarioStore'
import { ALERT_RULES, RULE_SET_VERSION } from '@shared/intelligence/rules.ts'
import { SCENARIO_SOURCES, inputDataId, type ScenarioAssumption, type ScenarioSource } from '@shared/intelligence/scenario.ts'
import type { FlightCategory } from '@/types'
import type { LevelChange } from '@shared/intelligence/engine.ts'
import { formatTime } from '@/utils/format'

const CHANGE_LABEL: Record<LevelChange, string> = {
  raised: 'Raised',
  lowered: 'Lowered',
  unchanged: 'No change',
  'became-unknown': 'Can no longer be assessed (Unknown, not an improvement)',
  'became-known': 'Can now be assessed',
}

type Tab = 'current' | 'whatif'
const TABS: { id: Tab; label: string }[] = [
  { id: 'current', label: 'Current assessment' },
  { id: 'whatif', label: 'What if scenario' },
]

/** Alert types grouped the way an operator thinks about them, with the level each group produces. */
const ALERT_GROUPS: { label: string; events: readonly string[] }[] = (() => {
  const tropical = (e: string) => /Hurricane|Tropical Storm|Storm Surge/.test(e)
  const w = ALERT_RULES.weather
  const c = ALERT_RULES.coastal
  return [
    { label: 'Tropical warnings (High)', events: [...w.high, ...c.high].filter(tropical) },
    { label: 'Tropical watches (Elevated)', events: [...w.elevated, ...c.elevated].filter(tropical) },
    { label: 'Weather warnings (High)', events: w.high.filter((e) => !tropical(e)) },
    { label: 'Weather watches and advisories (Elevated)', events: w.elevated.filter((e) => !tropical(e)) },
    { label: 'Coastal warnings (High)', events: c.high.filter((e) => !tropical(e)) },
    { label: 'Coastal watches and advisories (Elevated)', events: c.elevated.filter((e) => !tropical(e)) },
  ].filter((g) => g.events.length > 0)
})()

const DOMAIN_LABEL = { weather: 'Regional weather', coastal: 'Coastal', aviation: 'Aviation weather' } as const
const SOURCE_LABEL: Record<ScenarioSource, string> = { alerts: 'NWS alerts', storms: 'NHC storms', airports: 'Airport weather', waterLevels: 'Water levels' }

function describe(a: ScenarioAssumption): string {
  switch (a.kind) {
    case 'alert':
      return `${a.event} becomes active in zone ${a.ugc}`
    case 'cone':
      return 'A tropical cyclone forecast cone intersects the region'
    case 'airport-category':
      return `${a.icao} reports ${a.category}`
    case 'source-unavailable':
      return `${SOURCE_LABEL[a.source]} become unavailable`
  }
}

export function ImpactPage() {
  const [tab, setTab] = useState<Tab>('current')
  const { input, set } = useAssessments()
  const now = input.now
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ current: null, whatif: null })

  // WAI-ARIA tabs: arrow keys, Home and End move between tabs and select them.
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = TABS.findIndex((t) => t.id === tab)
    const next = e.key === 'ArrowRight' ? (i + 1) % TABS.length : e.key === 'ArrowLeft' ? (i - 1 + TABS.length) % TABS.length : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1
    if (next < 0) return
    e.preventDefault()
    setTab(TABS[next].id)
    tabRefs.current[TABS[next].id]?.focus()
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Operational exposure"
        description={`Deterministic TITAN rules (${RULE_SET_VERSION}) applied to official NOAA data. These are planning heuristics, not official classifications, and they estimate no probabilities.`}
      />

      <div role="tablist" aria-label="Assessment views" className="flex flex-wrap gap-2" onKeyDown={onTabKey}>
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el
            }}
            id={`tab-${t.id}`}
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            className={`whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm ${tab === t.id ? 'border-signal/60 bg-signal/10 text-signal' : 'border-base-700/60 text-slate-200 hover:text-slate-100'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'current' ? (
        <div role="tabpanel" id="panel-current" aria-labelledby="tab-current" className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {(['weather', 'coastal', 'aviation'] as const).map((d) => (
              <a key={d} href={`#assessment-${d}`} className="block rounded-lg border border-base-700/60 bg-base-900/40 p-3 hover:border-base-600">
                <div className="flex items-center justify-between gap-2 text-xs uppercase tracking-wider text-slate-300">
                  {DOMAIN_LABEL[d]}
                  <span className="normal-case tracking-normal text-signal">Evidence</span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <LevelBadge level={set[d].level} large />
                  <ModeChip mode={set[d].mode} />
                </div>
              </a>
            ))}
          </div>
          <h2 className="sr-only">Assessment details by domain</h2>
          <div className="grid gap-4 xl:grid-cols-3">
            <AssessmentCard a={set.weather} now={now} />
            <AssessmentCard a={set.coastal} now={now} />
            <AssessmentCard a={set.aviation} now={now} />
          </div>
          <AssistantPanel />
          <p className="text-xs text-slate-400">
            Rules and their sources are listed in the project documentation (docs/intelligence-rules.md). Official NWS and NHC
            products remain authoritative.
          </p>
        </div>
      ) : (
        <div role="tabpanel" id="panel-whatif" aria-labelledby="tab-whatif">
          <WhatIf />
        </div>
      )}
    </div>
  )
}

function WhatIf() {
  const { input } = useAssessments()
  const { assumptions, result, errors, add, remove, run, reset } = useScenarioStore()
  const region = input.region
  const events = ALERT_GROUPS.flatMap((g) => g.events)
  const [announce, setAnnounce] = useState('')
  const [kind, setKind] = useState<ScenarioAssumption['kind']>('alert')
  const [event, setEvent] = useState(events[0])
  const [ugc, setUgc] = useState(region.alertUgc[0])
  const [icao, setIcao] = useState(region.airports[0].icao)
  const [category, setCategory] = useState<FlightCategory>('IFR')
  const [source, setSource] = useState<ScenarioSource>('alerts')

  function addCurrent() {
    if (kind === 'alert') add({ kind, event, ugc })
    else if (kind === 'cone') add({ kind })
    else if (kind === 'airport-category') add({ kind, icao, category })
    else add({ kind, source })
  }

  const field = 'w-full rounded-lg border border-base-700/60 bg-base-900 px-2.5 py-2 text-sm text-slate-100'
  return (
    <div className="space-y-4">
      <div role="note" className="rounded-lg border border-amber-300/50 bg-amber-950/40 px-3 py-2 text-xs text-amber-100">
        <strong>Hypothetical.</strong> Scenarios run the same rules on a copy of the current data. Nothing here is real, nothing
        changes the live feeds, the header status or any official product, and nothing is saved.
      </div>

      <p role="status" className="sr-only">
        {announce}
      </p>
      <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
        <Panel title="Assumptions">
          <div className="space-y-3">
            <label className="block text-xs text-slate-300">
              Assumption
              <select aria-label="Assumption type" className={`${field} mt-1`} value={kind} onChange={(e) => setKind(e.target.value as ScenarioAssumption['kind'])}>
                <option value="alert">An official alert becomes active</option>
                <option value="cone">A forecast cone intersects the region</option>
                <option value="airport-category">An airport reports a flight category</option>
                <option value="source-unavailable">A data source becomes unavailable</option>
              </select>
            </label>
            {kind === 'alert' && (
              <>
                <label className="block text-xs text-slate-300">
                  Alert type
                  <select aria-label="Alert type" className={`${field} mt-1`} value={event} onChange={(e) => setEvent(e.target.value)}>
                    {ALERT_GROUPS.map((g) => (
                      <optgroup key={g.label} label={g.label}>
                        {g.events.map((ev) => (
                          <option key={ev}>{ev}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
                <label className="block text-xs text-slate-300">
                  County or zone
                  <select aria-label="County or zone" className={`${field} mt-1`} value={ugc} onChange={(e) => setUgc(e.target.value)}>
                    {region.alertUgc.map((u) => (
                      <option key={u}>{u}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {kind === 'airport-category' && (
              <>
                <label className="block text-xs text-slate-300">
                  Airport
                  <select aria-label="Airport" className={`${field} mt-1`} value={icao} onChange={(e) => setIcao(e.target.value)}>
                    {region.airports.map((a) => (
                      <option key={a.icao} value={a.icao}>
                        {a.icao} {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs text-slate-300">
                  Flight category
                  <select aria-label="Flight category" className={`${field} mt-1`} value={category} onChange={(e) => setCategory(e.target.value as FlightCategory)}>
                    {(['VFR', 'MVFR', 'IFR', 'LIFR'] as const).map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {kind === 'source-unavailable' && (
              <label className="block text-xs text-slate-300">
                Source
                <select aria-label="Source" className={`${field} mt-1`} value={source} onChange={(e) => setSource(e.target.value as ScenarioSource)}>
                  {SCENARIO_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {SOURCE_LABEL[s]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button onClick={addCurrent} className="w-full rounded-lg border border-base-600 px-3 py-2 text-sm text-slate-100 hover:bg-base-800">
              Add assumption
            </button>

            {assumptions.length > 0 && (
              <ul className="space-y-1 text-xs text-slate-200">
                {assumptions.map((a, i) => (
                  <li key={`${i}-${describe(a)}`} className="flex items-center justify-between gap-2 rounded-md border border-base-700/50 px-2 py-1">
                    <span>{describe(a)}</span>
                    <button onClick={() => remove(i)} aria-label={`Remove assumption ${i + 1}: ${describe(a)}`} className="shrink-0 rounded px-1 text-slate-300 hover:text-slate-100">
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {errors.length > 0 && (
              <ul role="alert" className="text-xs text-confidence-low">
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <button
                onClick={() => {
                  run(input)
                  const r = useScenarioStore.getState().result
                  setAnnounce(r ? `Hypothetical scenario run. ${r.changes.map((c) => `${DOMAIN_LABEL[c.domain]} ${c.baseline} to ${c.hypothetical}`).join('. ')}.` : '')
                }}
                disabled={assumptions.length === 0} className="flex-1 rounded-lg bg-signal px-3 py-2 text-sm font-semibold text-base-950 disabled:opacity-40">
                Run scenario
              </button>
              <button
                onClick={() => {
                  reset()
                  setAnnounce('Scenario cleared. Assumptions and results removed.')
                }}
                className="flex-1 rounded-lg border border-base-600 px-3 py-2 text-sm text-slate-100 hover:bg-base-800">
                Clear scenario
              </button>
            </div>
          </div>
        </Panel>

        <div className="space-y-4">
          {!result ? (
            <Panel title="Baseline versus hypothetical">
              <p className="text-sm text-slate-300">Add one or more assumptions and run the scenario to compare it with the current assessment.</p>
            </Panel>
          ) : (
            <>
              <Panel title="Baseline versus hypothetical" subtitle={result.assumptions.map(describe).join('. ')}>
                <p data-baseline={result.baselineSnapshotId} className="mb-2 text-xs text-slate-400">
                  Baseline is the snapshot captured when this scenario was run, at {formatTime(result.evaluatedAt)} (snapshot{' '}
                  <span className="font-mono">{result.baselineSnapshotId}</span>).
                  {inputDataId(input) !== result.inputDataId && (
                    <span className="text-confidence-medium"> Live data has changed since. Run the scenario again to compare with current data.</span>
                  )}
                </p>
                <ul className="space-y-2 sm:hidden" data-change-cards>
                  {result.changes.map((c) => (
                    <li key={c.domain} className="rounded-md border border-base-700/50 bg-base-900/40 p-2 text-sm">
                      <div className="text-slate-100">{DOMAIN_LABEL[c.domain]}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-300">
                        Current <LevelBadge level={c.baseline} /> <span aria-hidden="true">→</span> Hypothetical <LevelBadge level={c.hypothetical} />
                      </div>
                      <div className="mt-1 text-xs text-slate-200">
                        {CHANGE_LABEL[c.direction]}
                        {c.newRules.length > 0 && ` by ${c.newRules.join(', ')}`}
                      </div>
                    </li>
                  ))}
                </ul>
                <table className="hidden w-full text-left text-sm sm:table">
                  <thead className="text-xs uppercase tracking-wider text-slate-300">
                    <tr>
                      <th className="py-1.5 pr-3 font-medium">Domain</th>
                      <th className="py-1.5 pr-3 font-medium">Current</th>
                      <th className="py-1.5 pr-3 font-medium">Hypothetical</th>
                      <th className="py-1.5 font-medium">Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-base-700/40">
                    {result.changes.map((c) => (
                      <tr key={c.domain} data-change={c.direction}>
                        <td className="py-2 pr-3 text-slate-100">{DOMAIN_LABEL[c.domain]}</td>
                        <td className="py-2 pr-3"><LevelBadge level={c.baseline} /></td>
                        <td className="py-2 pr-3"><LevelBadge level={c.hypothetical} /></td>
                        <td className="py-2 text-xs text-slate-200">
                          {CHANGE_LABEL[c.direction]}
                          {c.newRules.length > 0 && ` by ${c.newRules.join(', ')}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
              <div className="grid gap-4 xl:grid-cols-3">
                <AssessmentCard a={result.hypothetical.weather} now={input.now} compact />
                <AssessmentCard a={result.hypothetical.coastal} now={input.now} compact />
                <AssessmentCard a={result.hypothetical.aviation} now={input.now} compact />
              </div>
              {(['weather', 'coastal', 'aviation'] as const).some((d) => result.hypothetical[d].considerations.length > 0) && (
                <Panel title="Things to review if this happened">
                  <ul className="list-inside list-disc text-xs text-slate-300">
                    {[...new Set((['weather', 'coastal', 'aviation'] as const).flatMap((d) => result.hypothetical[d].considerations))].map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </Panel>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
