import { useAppStore } from '@/stores/useAppStore'
import { useStormStore } from '@/stores/useStormStore'
import { useFeed } from '@/hooks/useFeed'
import { getInfraPoints } from '@/services/reference-infrastructure'
import { getRegion } from '@shared/regions.ts'

/** Everything both map renderers draw, already filtered by layer visibility. */
export function useMapOverlays() {
  const { regionId, layerVisibility: v } = useAppStore()
  const storms = useFeed('storms')
  const airports = useFeed('airports')
  const water = useFeed('waterLevels')
  const radar = useFeed('radar')
  const { selectedStormId, geometry, toggle } = useStormStore()
  const on = (id: string) => Boolean(v[id])
  return {
    region: getRegion(regionId),
    storms: on('storms') ? (storms.result?.data ?? []) : [],
    airports: on('airports') ? (airports.result?.data ?? []) : [],
    waterLevels: on('waterLevels') ? (water.result?.data ?? []) : [],
    radar: on('radar') && radar.result && radar.state !== 'stale' ? radar.result.data : null,
    radarState: radar.state,
    infra: on('infrastructure') ? getInfraPoints(regionId) : [],
    selectedStormId,
    geometry: on('storms') && geometry?.stormId === selectedStormId ? geometry : null,
    toggleStorm: toggle,
    layerOn: on,
  }
}

export type MapOverlays = ReturnType<typeof useMapOverlays>
