// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from './useAppStore'
import { LAYERS } from '@/services/layers'

function persisted() {
  return JSON.parse(localStorage.getItem('titan.app') ?? 'null')?.state
}

beforeEach(() => {
  localStorage.clear()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('useAppStore', () => {
  it('starts on Tampa Bay with the interactive map, default layers and demonstration mode off', () => {
    const s = useAppStore.getState()
    expect(s.regionId).toBe('tampa-bay')
    expect(s.mapMode).toBe('interactive')
    expect(s.demoMode).toBe(false)
    expect(s.layerVisibility).toEqual(Object.fromEntries(LAYERS.map((l) => [l.id, l.enabledByDefault])))
  })

  it('toggles, sets and resets layer visibility', () => {
    const id = LAYERS[0].id
    const initial = useAppStore.getState().layerVisibility[id]
    useAppStore.getState().toggleLayer(id)
    expect(useAppStore.getState().layerVisibility[id]).toBe(!initial)
    useAppStore.getState().setLayer(id, true)
    expect(useAppStore.getState().layerVisibility[id]).toBe(true)
    useAppStore.getState().resetLayers()
    expect(useAppStore.getState().layerVisibility[id]).toBe(initial)
  })

  it('ignores unknown regions', () => {
    useAppStore.getState().setRegion('fl-gulf-coast')
    expect(useAppStore.getState().regionId).toBe('tampa-bay')
  })

  it('persists map mode but never demonstration mode', () => {
    useAppStore.getState().setMapMode('compatibility')
    useAppStore.getState().setDemoMode(true)
    expect(persisted()).toMatchObject({ mapMode: 'compatibility' })
    expect(persisted()).not.toHaveProperty('demoMode')
  })

  it('migrates saved settings from the earlier version: removed region and layers are dropped', async () => {
    localStorage.setItem(
      'titan.app',
      JSON.stringify({
        state: { regionId: 'fl-gulf-coast', mapMode: 'interactive', layerVisibility: { flights: true, traffic: true, storms: false } },
        version: 0,
      }),
    )
    await useAppStore.persist.rehydrate()
    const s = useAppStore.getState()
    expect(s.regionId).toBe('tampa-bay')
    expect(s.mapMode).toBe('interactive')
    expect(Object.keys(s.layerVisibility).sort()).toEqual(LAYERS.map((l) => l.id).sort())
    expect(s.layerVisibility.storms).toBe(false)
  })
})
