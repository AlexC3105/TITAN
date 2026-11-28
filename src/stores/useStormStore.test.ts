import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStormStore } from './useStormStore'
import storms from '../demo/fixtures/nhc-storms-2026-09-30.json'
import geometry from '../../test/fixtures/nhc-storm-geometry-al082026.json'
import type { Storm, StormGeometry } from '@/types'

const list = storms as Storm[]
const geo = geometry as unknown as StormGeometry

beforeEach(() => {
  useStormStore.setState(useStormStore.getInitialState(), true)
})

function withLoader() {
  const loader = vi.fn(async (id: string) => (id === geo.stormId ? geo : null))
  useStormStore.getState().setLoader(loader)
  return loader
}

describe('useStormStore', () => {
  it('selecting a storm fetches its geometry; toggling again clears it', async () => {
    const loader = withLoader()
    await useStormStore.getState().toggle('al082026')
    expect(useStormStore.getState()).toMatchObject({ selectedStormId: 'al082026', geometryLoading: false })
    expect(useStormStore.getState().geometry?.advisoryNumber).toBe('008')
    await useStormStore.getState().toggle('al082026')
    expect(useStormStore.getState()).toMatchObject({ selectedStormId: null, geometry: null })
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('ignores a late geometry response for a storm that is no longer selected', async () => {
    let release!: (g: StormGeometry | null) => void
    useStormStore.getState().setLoader(() => new Promise((r) => (release = r)))
    const p = useStormStore.getState().select('al082026')
    await useStormStore.getState().select(null)
    release(geo)
    await p
    expect(useStormStore.getState().geometry).toBeNull()
  })

  it('does not refetch geometry when the advisory is unchanged, and refetches when it changes', async () => {
    const loader = withLoader()
    await useStormStore.getState().select('al082026')
    await useStormStore.getState().syncWithStorms(list)
    expect(loader).toHaveBeenCalledTimes(1)
    await useStormStore.getState().syncWithStorms(list.map((s) => (s.id === 'al082026' ? { ...s, advisoryNumber: '009' } : s)))
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('clears the selection when the storm is no longer active', async () => {
    withLoader()
    await useStormStore.getState().select('al082026')
    await useStormStore.getState().syncWithStorms([])
    expect(useStormStore.getState().selectedStormId).toBeNull()
  })
})
