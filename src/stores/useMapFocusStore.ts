import { create } from 'zustand'

// Shared "show this item on the map" request, used by the accessible list of
// plotted items so that both map renderers stay in sync with it.

export interface MapFocusTarget {
  id: string
  label: string
  coord: [number, number]
  /** Increments on every request, so asking for the same item twice still recentres. */
  seq: number
}

interface MapFocusState {
  target: MapFocusTarget | null
  show: (id: string, label: string, coord: [number, number]) => void
  clear: () => void
}

export const useMapFocusStore = create<MapFocusState>((set, get) => ({
  target: null,
  show: (id, label, coord) => set({ target: { id, label, coord, seq: (get().target?.seq ?? 0) + 1 } }),
  clear: () => set({ target: null }),
}))

/** True when the user asked the system to minimise motion. */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
