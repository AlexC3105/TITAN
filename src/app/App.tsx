import { useEffect } from 'react'
import { Routes, Route, Link, Navigate } from 'react-router-dom'
import { AppShell } from '@/layouts/AppShell'
import { DashboardPage } from '@/features/dashboard/DashboardPage'
import { WorldViewPage } from '@/features/world-view/WorldViewPage'
import { LayersPage } from '@/features/layers/LayersPage'
import { ImpactPage } from '@/features/impact/ImpactPage'
import { DataSourcesPage } from '@/features/data-sources/DataSourcesPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { AboutPage } from '@/features/about/AboutPage'
import { startFeeds } from '@/services/feeds/runtime'

export function App() {
  // One scheduler keeps every feed refreshed for the whole app.
  useEffect(() => startFeeds(), [])

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="world" element={<WorldViewPage />} />
        <Route path="layers" element={<LayersPage />} />
        <Route path="impact" element={<ImpactPage />} />
        {/* Former routes of the removed scenario tool. */}
        <Route path="scenarios" element={<Navigate to="/impact" replace />} />
        <Route path="reports" element={<Navigate to="/impact" replace />} />
        <Route path="data-sources" element={<DataSourcesPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="about" element={<AboutPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}

function NotFound() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
      <div className="font-mono text-4xl text-signal">404</div>
      <p className="text-sm text-slate-300">This page does not exist.</p>
      <Link to="/" className="text-sm text-signal hover:underline">
        Return to Dashboard
      </Link>
    </div>
  )
}
