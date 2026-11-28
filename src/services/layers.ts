import type { DataLayer } from '@/types'

// Map layers that actually render something. Feed layers show scheduled public
// data with its data state; the reference layer shows static locations.
export const LAYERS: DataLayer[] = [
  {
    id: 'storms',
    name: 'Tropical systems',
    kind: 'feed',
    feedId: 'storms',
    enabledByDefault: true,
    description: 'Active tropical cyclones from the NOAA National Hurricane Center, with the official forecast track and cone for the selected storm.',
  },
  {
    id: 'radar',
    name: 'Radar',
    kind: 'feed',
    feedId: 'radar',
    enabledByDefault: false,
    description: 'Latest NOAA MRMS base reflectivity mosaic, with its frame time.',
  },
  {
    id: 'airports',
    name: 'Airport weather',
    kind: 'feed',
    feedId: 'airports',
    enabledByDefault: true,
    description: 'Latest METAR observation and FAA flight category at the region airports (NOAA Aviation Weather Center).',
  },
  {
    id: 'waterLevels',
    name: 'Coastal water levels',
    kind: 'feed',
    feedId: 'waterLevels',
    enabledByDefault: true,
    description: 'Latest NOAA CO-OPS water level and its difference from the predicted tide at four tide stations.',
  },
  {
    id: 'infrastructure',
    name: 'Reference locations',
    kind: 'reference',
    enabledByDefault: true,
    description: 'Static, approximate positions of ports, bridges, hospitals and power facilities. Reference data, not live.',
  },
]
