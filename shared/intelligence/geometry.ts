import type { BBox } from '../regions.ts'
import type { GeoFeatureCollection } from '../types.ts'

// Minimal planar geometry for the cone rule: does any cone polygon intersect
// the region boundary box? Longitude and latitude are treated as planar, which
// is adequate at regional scale. No dependency needed.

type Pt = readonly [number, number]

function inBox([x, y]: Pt, [w, s, e, n]: BBox): boolean {
  return x >= w && x <= e && y >= s && y <= n
}

/** Even-odd ray casting. */
export function pointInRing([x, y]: Pt, ring: readonly (readonly number[])[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function orient(a: Pt, b: Pt, c: Pt): number {
  return Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
}

function onSegment(a: Pt, b: Pt, p: Pt): boolean {
  return Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1])
}

export function segmentsIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  if (o1 !== o2 && o3 !== o4) return true
  return (o1 === 0 && onSegment(a, b, c)) || (o2 === 0 && onSegment(a, b, d)) || (o3 === 0 && onSegment(c, d, a)) || (o4 === 0 && onSegment(c, d, b))
}

/** True if a polygon (outer ring first, holes after) intersects the box. */
export function polygonIntersectsBox(rings: readonly (readonly (readonly number[])[])[], box: BBox): boolean {
  const outer = rings[0]
  if (!outer || outer.length < 3) return false
  const [w, s, e, n] = box
  const corners: Pt[] = [[w, s], [e, s], [e, n], [w, n]]
  const holes = rings.slice(1)
  const insidePolygon = (p: Pt) => pointInRing(p, outer) && !holes.some((h) => pointInRing(p, h))
  if (outer.some((p) => inBox([p[0], p[1]], box))) return true
  if (corners.some(insidePolygon)) return true
  const edges: [Pt, Pt][] = corners.map((c, i) => [c, corners[(i + 1) % 4]])
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const a: Pt = [ring[i][0], ring[i][1]]
      const b: Pt = [ring[i + 1][0], ring[i + 1][1]]
      if (edges.some(([c, d]) => segmentsIntersect(a, b, c, d))) return true
    }
  }
  return false
}

/** True if any Polygon or MultiPolygon in the collection intersects the box. */
export function coneIntersectsBox(cone: GeoFeatureCollection | null, box: BBox): boolean {
  for (const f of cone?.features ?? []) {
    const g = f.geometry
    if (g.type === 'Polygon' && polygonIntersectsBox(g.coordinates, box)) return true
    if (g.type === 'MultiPolygon' && g.coordinates.some((p) => polygonIntersectsBox(p, box))) return true
  }
  return false
}
