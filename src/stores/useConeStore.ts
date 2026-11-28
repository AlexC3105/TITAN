import { create } from 'zustand'
import type { Storm, StormGeometry } from '@/types'
import type { ConeInput } from '@shared/intelligence/types.ts'

// Forecast cones of every active storm, for the cone rule (W-CONE). Refetched
// only when a storm's advisory changes. Kept separate from the map selection.

export type ConeLoader = (stormId: string) => Promise<StormGeometry | null>

interface ConeState {
  cones: Record<string, ConeInput & { advisoryNumber: string | null }>
  /** Bumped by clear() and by every sync: a sync only writes if no newer sync or reset happened meanwhile. */
  generation: number
  /** Bring the cones in line with the latest storm list. */
  sync: (storms: Storm[], load: ConeLoader) => Promise<void>
  clear: () => void
}

export const useConeStore = create<ConeState>()((set, get) => ({
  cones: {},
  generation: 0,
  sync: async (storms, load) => {
    const gen = get().generation + 1
    set({ generation: gen })
    const next: ConeState['cones'] = {}
    for (const s of storms) {
      const held = get().cones[s.id]
      if (held && held.status !== 'unavailable' && held.advisoryNumber === s.advisoryNumber) {
        next[s.id] = held
        continue
      }
      const g = await load(s.id)
      if (get().generation !== gen) return // superseded by a reset or a newer sync
      next[s.id] =
        g === null
          ? { status: 'unavailable', geometry: null, advisoryNumber: s.advisoryNumber }
          : g.cone
            ? { status: 'ok', geometry: g, advisoryNumber: s.advisoryNumber }
            : { status: 'no-product', geometry: g, advisoryNumber: s.advisoryNumber }
    }
    if (get().generation === gen) set({ cones: next })
  },
  clear: () => set({ cones: {}, generation: get().generation + 1 }),
}))
