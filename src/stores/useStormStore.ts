import { create } from 'zustand'
import type { Storm, StormGeometry } from '@/types'
import { fetchStormGeometry } from '@/services/adapters/nhcStorms'

// Storm selection and the selected storm's official forecast geometry, shared by
// both map renderers and the storm panel. The storm list itself is a scheduled
// feed (useFeedStore 'storms'). Not persisted: storm ids are short-lived.

export type GeometryLoader = (stormId: string) => Promise<StormGeometry | null>

interface StormState {
  selectedStormId: string | null
  geometry: StormGeometry | null
  geometryLoading: boolean
  /** Source of forecast geometry (live backend, or demonstration fixtures). */
  loader: GeometryLoader
  /** Bumped on every loader change and selection: late geometry from an older request is discarded. */
  requestId: number
  setLoader: (loader: GeometryLoader) => void
  select: (id: string | null) => Promise<void>
  toggle: (id: string) => Promise<void>
  /** Called after each storm-list refresh: drop a vanished selection, refetch on a new advisory. */
  syncWithStorms: (storms: Storm[]) => Promise<void>
}

export const useStormStore = create<StormState>()((set, get) => ({
  selectedStormId: null,
  geometry: null,
  geometryLoading: false,
  loader: fetchStormGeometry,
  requestId: 0,

  setLoader: (loader) => set({ loader, selectedStormId: null, geometry: null, geometryLoading: false, requestId: get().requestId + 1 }),

  select: async (id) => {
    const requestId = get().requestId + 1
    set({ selectedStormId: id, geometry: null, geometryLoading: id !== null, requestId })
    if (id === null) return
    const geometry = await get().loader(id)
    // Ignore a late response from an older request (another selection, or a live or demonstration loader change).
    if (get().requestId === requestId) set({ geometry, geometryLoading: false })
  },

  toggle: (id) => get().select(get().selectedStormId === id ? null : id),

  syncWithStorms: async (storms) => {
    const { selectedStormId, geometry } = get()
    if (!selectedStormId) return
    const current = storms.find((s) => s.id === selectedStormId)
    if (!current) await get().select(null)
    else if (geometry && current.advisoryNumber !== geometry.advisoryNumber) await get().select(selectedStormId)
  },
}))
