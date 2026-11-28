import type { FlightCategory, InfraKind } from '@/types'

// Marker colours shared by both renderers and the legend.

export const INFRA_COLOR: Record<InfraKind, string> = {
  port: '#fbbf24',
  bridge: '#38bdf8',
  hospital: '#fb7185',
  airport: '#a78bfa',
  power: '#facc15',
}

/** FAA flight category colours as used on aviation weather charts. */
export const FLIGHT_CATEGORY_COLOR: Record<FlightCategory | 'unknown', string> = {
  VFR: '#22c55e',
  MVFR: '#3b82f6',
  IFR: '#ef4444',
  LIFR: '#d946ef',
  unknown: '#94a3b8',
}

export const FLIGHT_CATEGORY_LABEL: Record<FlightCategory, string> = {
  VFR: 'VFR, visual flight rules',
  MVFR: 'MVFR, marginal visual',
  IFR: 'IFR, instrument flight rules',
  LIFR: 'LIFR, low instrument',
}

export const WATER_COLOR = '#2dd4bf'

/** "+0.417 ft" / "-0.120 ft" / "n/a" (CO-OPS three-decimal precision) */
export function signedFeet(v: number | null): string {
  if (v === null) return 'n/a'
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(3)} ft`
}
