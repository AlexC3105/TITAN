import type { SourceInfo } from '../types.ts'

// Every public source TITAN uses. All are keyless and need no registration.
// Attribution strings are shown in the UI next to the data.

export const SOURCES = {
  nwsObservation: {
    id: 'nws-observation',
    name: 'NWS station observation',
    url: 'https://www.weather.gov/documentation/services-web-api',
    attribution: 'National Weather Service (NOAA)',
  },
  nwsForecast: {
    id: 'nws-forecast',
    name: 'NWS public forecast',
    url: 'https://www.weather.gov/documentation/services-web-api',
    attribution: 'National Weather Service (NOAA)',
  },
  nwsAlerts: {
    id: 'nws-alerts',
    name: 'NWS active alerts',
    url: 'https://www.weather.gov/documentation/services-web-api',
    attribution: 'National Weather Service (NOAA)',
  },
  nhc: {
    id: 'nhc-storms',
    name: 'NHC active tropical cyclones',
    url: 'https://www.nhc.noaa.gov/gis/',
    attribution: 'NOAA National Hurricane Center',
  },
  awc: {
    id: 'awc-airports',
    name: 'Aviation Weather Center METAR and TAF',
    url: 'https://aviationweather.gov/data/api/',
    attribution: 'NOAA Aviation Weather Center',
  },
  coops: {
    id: 'coops-water-levels',
    name: 'NOAA CO-OPS water levels',
    url: 'https://api.tidesandcurrents.noaa.gov/api/prod/',
    attribution: 'NOAA Tides and Currents (CO-OPS)',
  },
  radar: {
    id: 'ncep-radar',
    name: 'NOAA MRMS base reflectivity mosaic',
    url: 'https://opengeo.ncep.noaa.gov/geoserver/www/index.html',
    attribution: 'NOAA NCEP / NWS MRMS',
  },
} as const satisfies Record<string, SourceInfo>

export type SourceKey = keyof typeof SOURCES
