// App-side types. Data contracts shared with the local backend live in
// shared/types.ts and are re-exported here for convenience.
export type * from '@shared/types.ts'

import type { FeedId } from '@/services/feeds/health'

/** A map layer. Feed layers render scheduled public data; reference layers are static. */
export interface DataLayer {
  id: string
  name: string
  description: string
  kind: 'feed' | 'reference'
  /** The scheduled feed that backs this layer (feed layers only). */
  feedId?: FeedId
  /** Default visibility in World View. */
  enabledByDefault: boolean
}

export type InfraKind = 'port' | 'bridge' | 'hospital' | 'airport' | 'power'

/** A static, approximate reference location (not live data). */
export interface InfraPoint {
  id: string
  name: string
  kind: InfraKind
  regionId: string
  /** [lon, lat] */
  coord: [number, number]
}
