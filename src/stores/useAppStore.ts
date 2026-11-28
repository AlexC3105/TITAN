import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { LAYERS } from '@/services/layers'
import { DEFAULT_REGION_ID, findRegion } from '@shared/regions.ts'

function defaultLayerVisibility(): Record<string, boolean> {
  return Object.fromEntries(LAYERS.map((l) => [l.id, l.enabledByDefault]))
}

export type MapMode = 'interactive' | 'compatibility'

interface AppState {
  regionId: string
  layerVisibility: Record<string, boolean>
  sidebarCollapsed: boolean
  /** 'interactive' = MapLibre/WebGL; 'compatibility' = raster-tile fallback (no GPU). */
  mapMode: MapMode
  /** Demonstration mode shows recorded samples. Never persisted: every visit starts live. */
  demoMode: boolean
  setRegion: (id: string) => void
  toggleLayer: (id: string) => void
  setLayer: (id: string, visible: boolean) => void
  toggleSidebar: () => void
  resetLayers: () => void
  setMapMode: (mode: MapMode) => void
  setDemoMode: (on: boolean) => void
}

type Persisted = Pick<AppState, 'regionId' | 'layerVisibility' | 'sidebarCollapsed' | 'mapMode'>

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      regionId: DEFAULT_REGION_ID,
      layerVisibility: defaultLayerVisibility(),
      sidebarCollapsed: false,
      mapMode: 'interactive',
      demoMode: false,
      setRegion: (id) => set({ regionId: findRegion(id) ? id : DEFAULT_REGION_ID }),
      toggleLayer: (id) => set((s) => ({ layerVisibility: { ...s.layerVisibility, [id]: !s.layerVisibility[id] } })),
      setLayer: (id, visible) => set((s) => ({ layerVisibility: { ...s.layerVisibility, [id]: visible } })),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      resetLayers: () => set({ layerVisibility: defaultLayerVisibility() }),
      setMapMode: (mode) => set({ mapMode: mode }),
      setDemoMode: (on) => set({ demoMode: on }),
    }),
    {
      name: 'titan.app',
      version: 2,
      partialize: (s): Persisted => ({
        regionId: s.regionId,
        layerVisibility: s.layerVisibility,
        sidebarCollapsed: s.sidebarCollapsed,
        mapMode: s.mapMode,
      }),
      // Earlier versions stored removed regions and layers (flights, traffic, ...): keep only what still exists.
      migrate: (persisted) => {
        const p = (persisted ?? {}) as Partial<Persisted>
        const defaults = defaultLayerVisibility()
        const saved = p.layerVisibility ?? {}
        return {
          regionId: p.regionId && findRegion(p.regionId) ? p.regionId : DEFAULT_REGION_ID,
          layerVisibility: Object.fromEntries(Object.keys(defaults).map((k) => [k, saved[k] ?? defaults[k]])),
          sidebarCollapsed: p.sidebarCollapsed ?? false,
          mapMode: p.mapMode === 'compatibility' ? 'compatibility' : 'interactive',
        } satisfies Persisted
      },
    },
  ),
)
