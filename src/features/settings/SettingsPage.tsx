import { PageHeader } from '@/components/PageHeader'
import { Panel } from '@/components/Panel'
import { useAppStore } from '@/stores/useAppStore'

export function SettingsPage() {
  const { mapMode, setMapMode, demoMode, setDemoMode } = useAppStore()

  function resetAll() {
    localStorage.removeItem('titan.app')
    // Left over from the removed scenario tool.
    localStorage.removeItem('titan.scenarios')
    location.reload()
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" description="Preferences for this device." />

      <div className="grid gap-4 md:grid-cols-2">
        <Panel title="Map rendering">
          <div className="flex gap-2" role="group" aria-label="Map renderer">
            {(['interactive', 'compatibility'] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMapMode(m)}
                aria-pressed={mapMode === m}
                className={`flex-1 rounded-lg border px-3 py-2 text-xs ${
                  mapMode === m ? 'border-signal/60 bg-signal/10 text-signal' : 'border-base-700/60 text-slate-300 hover:text-slate-100'
                }`}
              >
                {m === 'compatibility' ? 'Compatibility (no GPU)' : 'Interactive (WebGL)'}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-400">
            Interactive uses MapLibre and WebGL over the OpenFreeMap basemap. Compatibility draws USGS raster tiles and works on any device. Without WebGL the compatibility map is used automatically.
          </p>
        </Panel>

        <Panel title="Demonstration mode">
          <label className="flex items-center justify-between gap-3 text-sm text-slate-200">
            <span>Show recorded samples instead of live data</span>
            <input type="checkbox" checked={demoMode} onChange={(e) => setDemoMode(e.target.checked)} className="h-4 w-4 accent-fuchsia-400" />
          </label>
          <p className="mt-2 text-xs text-slate-400">
            For presentations when nothing notable is happening. Every panel is labelled as a historical sample and a banner
            stays on screen. It switches off when the page is reloaded.
          </p>
        </Panel>

        <Panel title="Install">
          <p className="text-sm text-slate-300">
            TITAN is an installable web app. Use the browser Install app or Add to Home Screen action to run it standalone. The
            app shell works offline. Feed data needs a connection.
          </p>
        </Panel>

        <Panel title="Data and privacy">
          <p className="text-sm text-slate-300">
            Preferences are stored only in this browser. TITAN collects no personal data and sends nothing anywhere except
            requests for public data.
          </p>
          <button
            onClick={resetAll}
            className="mt-3 rounded-lg border border-confidence-low/40 bg-confidence-low/10 px-3 py-1.5 text-xs text-confidence-low hover:bg-confidence-low/20"
          >
            Reset all local data
          </button>
        </Panel>
      </div>
    </div>
  )
}
