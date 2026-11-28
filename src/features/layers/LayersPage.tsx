import { PageHeader } from '@/components/PageHeader'
import { LayerList } from '@/components/LayerList'
import { useAppStore } from '@/stores/useAppStore'

export function LayersPage() {
  const resetLayers = useAppStore((s) => s.resetLayers)
  return (
    <div className="space-y-5">
      <PageHeader
        title="Layers"
        description="Choose which layers the maps draw. Only layers that render real or clearly labelled reference data are listed."
        actions={
          <button onClick={resetLayers} className="rounded-lg border border-base-700/60 bg-base-850 px-3 py-1.5 text-xs text-slate-200 hover:text-slate-100">
            Reset defaults
          </button>
        }
      />
      <div className="max-w-2xl">
        <LayerList detailed />
      </div>
    </div>
  )
}
