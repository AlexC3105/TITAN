import { useAppStore } from '@/stores/useAppStore'
import { useFeedStore } from '@/stores/useFeedStore'
import { getRegion } from '@shared/regions.ts'
import { FEED_CONFIGS } from '@/services/feeds/runtime'
import { appHealth, type AppHealthLevel } from '@/services/dataState'
import { useNow } from '@/hooks/useNow'
import { Icon } from '@/components/Icon'

const TONE: Record<AppHealthLevel, string> = {
  ok: 'bg-confidence-high',
  checking: 'bg-signal',
  degraded: 'bg-confidence-medium',
  down: 'bg-confidence-low',
  offline: 'bg-slate-400',
  demo: 'bg-fuchsia-400',
}

export function TopBar() {
  const { regionId, toggleSidebar, demoMode, sidebarCollapsed } = useAppStore()
  const records = useFeedStore((s) => s.records)
  const online = useFeedStore((s) => s.online)
  const now = useNow(5_000)
  const region = getRegion(regionId)
  const health = appHealth(records, FEED_CONFIGS, now, online, demoMode)

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-base-700/60 bg-base-900/70 px-4 backdrop-blur">
      <button
        onClick={toggleSidebar}
        className="hidden rounded-lg p-2 text-slate-300 hover:bg-base-800/60 hover:text-slate-100 md:block"
        aria-label="Collapse navigation"
        aria-pressed={sidebarCollapsed}
      >
        <Icon name="menu" />
      </button>

      <div className="flex min-w-0 items-center gap-2 text-slate-200">
        <Icon name="pin" className="h-4 w-4 shrink-0 text-signal" />
        <span className="truncate text-sm font-medium">{region.name}</span>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <span
          role="status"
          title={health.detail}
          data-health={health.level}
          className="inline-flex items-center gap-1.5 rounded-full border border-base-700/60 bg-base-900/60 px-2.5 py-1 text-xs text-slate-200"
        >
          <span className={`h-1.5 w-1.5 rounded-full ${TONE[health.level]}`} aria-hidden="true" />
          {health.label}
        </span>
      </div>
    </header>
  )
}
