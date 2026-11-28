import type { InfraPoint } from '@/types'

// Static reference locations for the Infrastructure layer. Approximate positions
// of well-known facilities, shown as reference data only (never as live data).
export const INFRA_POINTS: InfraPoint[] = [
  { id: 'port-tampa', name: 'Port Tampa Bay', kind: 'port', regionId: 'tampa-bay', coord: [-82.43, 27.917] },
  { id: 'skyway', name: 'Sunshine Skyway Bridge', kind: 'bridge', regionId: 'tampa-bay', coord: [-82.656, 27.62] },
  { id: 'howard-frankland', name: 'Howard Frankland Bridge', kind: 'bridge', regionId: 'tampa-bay', coord: [-82.591, 27.925] },
  { id: 'tgh', name: 'Tampa General Hospital', kind: 'hospital', regionId: 'tampa-bay', coord: [-82.459, 27.937] },
  { id: 'big-bend', name: 'Big Bend Power Station', kind: 'power', regionId: 'tampa-bay', coord: [-82.403, 27.795] },
  { id: 'port-manatee', name: 'Port Manatee', kind: 'port', regionId: 'tampa-bay', coord: [-82.563, 27.638] },
  { id: 'bayfront', name: 'Bayfront Health St. Petersburg', kind: 'hospital', regionId: 'tampa-bay', coord: [-82.637, 27.77] },
]

export function getInfraPoints(regionId: string): InfraPoint[] {
  return INFRA_POINTS.filter((p) => p.regionId === regionId)
}
