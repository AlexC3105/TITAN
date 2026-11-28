import type { AlertsPayload, FeedEnvelope } from '@/types'
import { fetchEnvelope, isArray, isObject } from '@/services/http'

// NWS active alerts already filtered to the region's county and zone (UGC)
// scope by the local API. On failure the request rejects: no alert is invented.

const isAlerts = (d: unknown): d is AlertsPayload => isObject(d) && isArray(d.alerts) && typeof d.statewideCount === 'number'

export const nwsAlertsAdapter = {
  id: 'alerts',
  fetch: (regionId: string): Promise<FeedEnvelope<AlertsPayload>> =>
    fetchEnvelope(`/api/v1/regions/${encodeURIComponent(regionId)}/alerts`, isAlerts),
}
