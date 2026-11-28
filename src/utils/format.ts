export function compactNumber(n: number): string {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}

/** "27 Nov, 21:15 EST" in the viewer's time zone. */
export function formatTime(iso: string | null): string {
  if (!iso) return 'unknown time'
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return 'unknown time'
  return d.toLocaleString('en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
}

export function cToF(c: number): number {
  return (c * 9) / 5 + 32
}

export function kmhToMph(k: number): number {
  return k / 1.609344
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']

export function compass(deg: number): string {
  return COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16]
}
