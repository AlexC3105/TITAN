import { Panel } from '@/components/Panel'
import { StateBadge } from '@/components/Badge'
import { FeedEmpty, FeedMeta } from '@/components/FeedMeta'
import { useFeed } from '@/hooks/useFeed'
import { useStormStore } from '@/stores/useStormStore'
import { classificationLabel, formatMovement, formatPosition } from '@/services/stormGeometry'
import { formatTime } from '@/utils/format'
import type { Storm } from '@/types'

// Active tropical systems from NOAA / NHC. Shows only fields NHC publishes, with
// units as published (wind in knots, pressure in mb, motion in mph).

const CONE_NOTE =
  'The NHC cone shows the probable track of the storm center. It does not show the size of the storm or all of its hazards.'

function Row({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex justify-between gap-3 py-0.5">
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-right text-slate-200">{value ?? 'not reported'}</dd>
    </div>
  )
}

function StormDetails({ storm }: { storm: Storm }) {
  const { geometry, geometryLoading } = useStormStore()
  const forecast =
    geometry?.stormId !== storm.id
      ? null
      : geometry.track || geometry.cone
        ? `Advisory ${geometry.advisoryNumber ?? 'n/a'}${geometry.issuance ? `, ${geometry.issuance}` : ''}`
        : 'No forecast track or cone published'

  return (
    <div className="mt-2 rounded-lg border border-base-700/60 bg-base-900/60 p-3 text-xs">
      <div className="mb-1 text-sm font-semibold text-slate-100">
        {classificationLabel(storm.classification)} {storm.name}
      </div>
      <dl>
        <Row label="Classification (NHC)" value={storm.classification || null} />
        <Row label="Position" value={formatPosition(storm.coord)} />
        <Row label="Max sustained wind" value={storm.intensityKt !== null ? `${storm.intensityKt} kt` : null} />
        <Row label="Min pressure" value={storm.pressureMb !== null ? `${storm.pressureMb} mb` : null} />
        <Row label="Movement" value={formatMovement(storm.movementDirDeg, storm.movementSpeedMph)} />
        <Row label="Advisory" value={storm.advisoryNumber} />
        <Row label="Last NHC update" value={storm.lastUpdate ? formatTime(storm.lastUpdate) : null} />
        <Row label="Forecast" value={geometryLoading ? 'Loading…' : (forecast ?? 'Unavailable')} />
      </dl>
      <p className="mt-2 text-xs leading-snug text-slate-400">{CONE_NOTE}</p>
    </div>
  )
}

export function StormPanel() {
  const view = useFeed('storms')
  const { selectedStormId, toggle } = useStormStore()
  const storms = view.result?.data ?? null
  const selected = storms?.find((s) => s.id === selectedStormId) ?? null

  return (
    <Panel
      title="Tropical systems"
      subtitle="NOAA National Hurricane Center"
      actions={
        <div className="flex items-center gap-2">
          {storms && <span className="text-xs text-slate-300">{storms.length}</span>}
          <StateBadge state={view.state} />
        </div>
      }
    >
      {!storms ? (
        <FeedEmpty view={view} what="Storm list" />
      ) : storms.length === 0 ? (
        <div className="flex min-h-12 items-center justify-center text-sm text-slate-300">No active tropical systems.</div>
      ) : (
        <ul className="space-y-1">
          {storms.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => void toggle(s.id)}
                aria-pressed={s.id === selectedStormId}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm ${
                  s.id === selectedStormId ? 'bg-signal/10 text-slate-100' : 'text-slate-200 hover:bg-base-800/60'
                }`}
              >
                <span>
                  <span className="font-mono text-xs text-slate-300">{s.classification}</span> {s.name}
                </span>
                <span className="text-xs text-slate-300">{s.intensityKt !== null ? `${s.intensityKt} kt` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && <StormDetails storm={selected} />}
      {storms && storms.length > 0 && <p className="mt-2 text-xs text-slate-400">Select a system to show its official forecast track and cone on the map.</p>}
      <FeedMeta view={view} />
    </Panel>
  )
}
