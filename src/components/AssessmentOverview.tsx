import { Link } from 'react-router-dom'
import { Panel } from '@/components/Panel'
import { LevelBadge, ModeChip, CompletenessChip } from '@/components/AssessmentCard'
import { useAssessments } from '@/services/intelligence'

const LABEL = { weather: 'Regional weather', coastal: 'Coastal', aviation: 'Aviation weather' } as const

/** Dashboard summary of the current assessments. Details on the Impact page. */
export function AssessmentOverview() {
  const { set } = useAssessments()
  return (
    <Panel
      title="Operational exposure"
      subtitle={`Deterministic TITAN rules (${set.ruleSetVersion}). Not official classifications.`}
      actions={
        <Link to="/impact" className="text-xs text-signal hover:underline">
          Evidence and What if
        </Link>
      }
    >
      <ul className="grid gap-3 sm:grid-cols-3">
        {(['weather', 'coastal', 'aviation'] as const).map((d) => (
          <li key={d} data-overview={d} className="rounded-lg border border-base-700/60 bg-base-900/40 p-3">
            <div className="text-xs uppercase tracking-wider text-slate-300">{LABEL[d]}</div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <LevelBadge level={set[d].level} large />
              <ModeChip mode={set[d].mode} />
            </div>
            <div className="mt-1">
              <CompletenessChip a={set[d]} />
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  )
}
