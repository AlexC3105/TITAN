import { Outlet } from 'react-router-dom'
import { Sidebar } from '@/components/Sidebar'
import { TopBar } from '@/components/TopBar'
import { MobileNav } from '@/components/MobileNav'
import { DemoBanner } from '@/components/DemoBanner'

/** App shell: persistent sidebar (desktop) + top bar + routed content. */
export function AppShell() {
  return (
    <div className="flex h-dvh w-full overflow-hidden bg-base-950 text-slate-200">
      <a href="#main" className="sr-only z-50 rounded-md bg-signal px-3 py-2 text-sm font-semibold text-base-950 focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to main content
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <DemoBanner />
        <main id="main" tabIndex={-1} className="flex-1 overflow-y-auto px-4 pb-24 pt-5 focus:outline-none md:px-6 md:pb-6">
          <Outlet />
        </main>
        <MobileNav />
      </div>
    </div>
  )
}
