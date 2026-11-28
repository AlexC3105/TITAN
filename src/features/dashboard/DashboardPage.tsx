import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { RegionMap } from '@/components/RegionMap'
import { AlertsPanel } from '@/components/AlertsPanel'
import { FeedHealthPanel } from '@/components/FeedHealthPanel'
import { ObservationPanel, ForecastPanel } from '@/components/WeatherPanel'
import { StormPanel } from '@/components/StormPanel'
import { AirportsPanel } from '@/components/AirportsPanel'
import { WaterLevelsPanel } from '@/components/WaterLevelsPanel'
import { AssessmentOverview } from '@/components/AssessmentOverview'

export function DashboardPage() {
  return (
    <div className="space-y-5">
      <PageHeader
        title="Dashboard"
        description="Current public weather, alerts, tropical, aviation and coastal information for the region, with the source and age of every item."
      />

      <AssessmentOverview />

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel
          title="Region map"
          className="lg:col-span-2"
          actions={
            <Link to="/world" className="whitespace-nowrap text-xs text-signal hover:underline">
              Open World View
            </Link>
          }
        >
          <RegionMap className="h-[30rem]" legend={false} />
        </Panel>
        <FeedHealthPanel />
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <ObservationPanel />
        <ForecastPanel />
        <StormPanel />
      </div>

      <AlertsPanel />

      <div className="grid gap-5 lg:grid-cols-2">
        <AirportsPanel />
        <WaterLevelsPanel />
      </div>
    </div>
  )
}
