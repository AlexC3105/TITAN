import { PageHeader } from '@/components/PageHeader'
import { RegionMap } from '@/components/RegionMap'
import { AlertsPanel } from '@/components/AlertsPanel'
import { StormPanel } from '@/components/StormPanel'
import { ObservationPanel } from '@/components/WeatherPanel'
import { LayerList } from '@/components/LayerList'
import { WaterLevelsPanel } from '@/components/WaterLevelsPanel'

export function WorldViewPage() {
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="World View" description="Map of the region with public data layers. Each layer shows its source and data state." />
      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[1fr_20rem]">
        <RegionMap className="min-h-[28rem]" />
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
          <LayerList />
          <StormPanel />
          <ObservationPanel />
          <AlertsPanel max={3} />
          <WaterLevelsPanel />
        </div>
      </div>
    </div>
  )
}
