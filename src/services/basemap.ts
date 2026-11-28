// Keyless basemaps. Neither needs an account, key or registration.
//
// - Interactive renderer: OpenFreeMap vector tiles (OpenMapTiles schema, built
//   from OpenStreetMap). Attribution is supplied by the tile source itself and
//   shown by MapLibre's attribution control.
// - Compatibility renderer: USGS The National Map topographic raster tiles
//   (public domain, United States coverage), darkened with a CSS filter.

export const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/dark'
export const OPENFREEMAP_ATTRIBUTION = 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap'

export const USGS_TILE_TEMPLATE = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}'
export const USGS_ATTRIBUTION = 'Basemap: USGS The National Map'
export const USGS_MAX_ZOOM = 16

/** Darkens the light USGS topo map to match the dark interface. */
export const USGS_DARK_FILTER = 'invert(1) hue-rotate(180deg) brightness(0.85) contrast(0.9) saturate(0.6)'

export function usgsTileUrl(z: number, x: number, y: number): string {
  return USGS_TILE_TEMPLATE.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
}

/** Plain background used when the vector basemap cannot be loaded. Overlays still draw on it. */
export const FALLBACK_STYLE = {
  version: 8 as const,
  sources: {},
  layers: [{ id: 'background', type: 'background' as const, paint: { 'background-color': '#0a1626' } }],
}

const ORIGIN_SHIFT = 20037508.342789244

/** EPSG:3857 bounding box of a web-mercator tile, for WMS overlays. */
export function tileBbox3857(z: number, x: number, y: number): [number, number, number, number] {
  const size = (2 * ORIGIN_SHIFT) / 2 ** z
  const minX = x * size - ORIGIN_SHIFT
  const maxY = ORIGIN_SHIFT - y * size
  return [minX, maxY - size, minX + size, maxY]
}

export function wmsTileUrl(template: string, z: number, x: number, y: number): string {
  return template.replace('{bbox-epsg-3857}', tileBbox3857(z, x, y).join(','))
}
