import type { AssessmentDomain } from './types.ts'

// Rule set TITAN-OI 1.0.0. Documented in docs/intelligence-rules.md; any change
// to these lists or to the engine logic must change the version and the document.

export const RULE_SET_VERSION = 'TITAN-OI 1.1.0'

const MIN = 60_000
const HOUR = 60 * MIN

/** How long each input stays usable (judged by its own time). */
export const INPUT_MAX_AGE_MS = {
  /** Alert list: "as of" its retrieval. */
  alertList: 15 * MIN,
  /** Active-storm list: "as of" its retrieval. */
  stormList: 30 * MIN,
  stormAdvisory: 8 * HOUR,
  airportObservation: 2 * HOUR,
  waterLevel: 30 * MIN,
} as const

/** Event allowlists by domain and level. Exact NWS event names. */
export const ALERT_RULES: Record<'weather' | 'coastal', { high: readonly string[]; elevated: readonly string[]; informational: readonly string[] }> = {
  weather: {
    high: [
      'Tornado Warning', 'Severe Thunderstorm Warning', 'Flash Flood Warning', 'Flood Warning', 'Hurricane Warning',
      'Tropical Storm Warning', 'Extreme Wind Warning', 'High Wind Warning', 'Extreme Heat Warning', 'Excessive Heat Warning',
      'Freeze Warning', 'Hard Freeze Warning', 'Extreme Cold Warning', 'Wind Chill Warning',
    ],
    elevated: [
      'Tornado Watch', 'Severe Thunderstorm Watch', 'Flood Watch', 'Flash Flood Watch', 'Hurricane Watch', 'Tropical Storm Watch',
      'High Wind Watch', 'Extreme Heat Watch', 'Excessive Heat Watch', 'Freeze Watch', 'Hard Freeze Watch', 'Extreme Cold Watch',
      'Wind Chill Watch', 'Wind Advisory', 'Heat Advisory', 'Flood Advisory', 'Dense Fog Advisory', 'Frost Advisory',
      'Cold Weather Advisory', 'Wind Chill Advisory',
    ],
    informational: ['Red Flag Warning', 'Fire Weather Watch', 'Special Weather Statement', 'Hazardous Weather Outlook'],
  },
  coastal: {
    high: ['Storm Surge Warning', 'Coastal Flood Warning', 'High Surf Warning'],
    elevated: ['Storm Surge Watch', 'Coastal Flood Watch', 'Coastal Flood Advisory', 'High Surf Advisory'],
    informational: ['Coastal Flood Statement', 'Rip Current Statement', 'Beach Hazards Statement'],
  },
}

/**
 * Canonical rule table (TITAN-OI 1.1.0): the domain, level and kind of evidence each rule is based on. The engine
 * fires exactly these rules, and the assistant's snapshot consistency checks use this table (the engine tests and
 * shared/assistant/consistency.test.ts confirm the two agree).
 */
export interface RuleSpec {
  domain: AssessmentDomain
  level: 'low' | 'elevated' | 'high'
  evidence: 'alert' | 'cone' | 'airport'
  /** Alert rules: the official events that can support this rule. */
  events?: readonly string[]
  /** Airport rules: the flight category that supports this rule. */
  category?: 'VFR' | 'MVFR' | 'IFR' | 'LIFR'
}

export const RULE_TABLE: Readonly<Record<string, RuleSpec>> = {
  'W-WARN': { domain: 'weather', level: 'high', evidence: 'alert', events: ALERT_RULES.weather.high },
  'W-WATCH': { domain: 'weather', level: 'elevated', evidence: 'alert', events: ALERT_RULES.weather.elevated },
  'W-CONE': { domain: 'weather', level: 'elevated', evidence: 'cone' },
  'C-WARN': { domain: 'coastal', level: 'high', evidence: 'alert', events: ALERT_RULES.coastal.high },
  'C-WATCH': { domain: 'coastal', level: 'elevated', evidence: 'alert', events: ALERT_RULES.coastal.elevated },
  'A-LIFR': { domain: 'aviation', level: 'high', evidence: 'airport', category: 'LIFR' },
  'A-IFR': { domain: 'aviation', level: 'high', evidence: 'airport', category: 'IFR' },
  'A-MVFR': { domain: 'aviation', level: 'elevated', evidence: 'airport', category: 'MVFR' },
  'A-VFR': { domain: 'aviation', level: 'low', evidence: 'airport', category: 'VFR' },
}

/** Level each rule produces, derived from RULE_TABLE. */
export const RULE_LEVELS: Readonly<Record<string, RuleSpec['level']>> = Object.fromEntries(Object.entries(RULE_TABLE).map(([id, r]) => [id, r.level]))

/** Every event any rule can fire on (used to validate scenario assumptions). */
export const ASSESSED_EVENTS: readonly string[] = [
  ...ALERT_RULES.weather.high,
  ...ALERT_RULES.weather.elevated,
  ...ALERT_RULES.coastal.high,
  ...ALERT_RULES.coastal.elevated,
]

/** Neutral planning prompts per rule. They describe checks, never outcomes. */
export const CONSIDERATIONS: Record<string, readonly string[]> = {
  'W-WARN': [
    'Review outdoor work, field staff and travel plans against the official warning and its valid times.',
    'Confirm that staff can receive official warnings and know the site shelter procedure.',
  ],
  'W-WATCH': ['Review plans that depend on outdoor conditions and monitor the official products for upgrades.'],
  'W-CONE': [
    'Review tropical preparedness steps and supply timelines while the region is in the official forecast cone.',
    'Check the latest NHC advisory and local NWS products. The cone shows the probable track of the center, not the size of the storm or its impacts.',
  ],
  'C-WARN': ['Review coastal sites, waterfront operations and low-lying access routes against the official warning.'],
  'C-WATCH': ['Monitor coastal products and review plans for waterfront and low-lying locations.'],
  'A-HIGH': ['Check with airlines, operators or airport notices before relying on scheduled aviation movements. TITAN does not report delays.'],
  'A-ELEVATED': ['Allow for possible aviation weather constraints when planning time-critical travel or shipments. Check official sources.'],
}

export const LIMITATIONS: Record<AssessmentDomain, readonly string[]> = {
  weather: [
    'TITAN heuristic, not an official NOAA classification.',
    'The NHC cone is compared with the region boundary box, an approximation of the four counties.',
    'Only the listed NWS event types are assessed. Fire weather and marine products are not.',
  ],
  coastal: [
    'TITAN heuristic, not an official NOAA classification.',
    'Tide residuals are context only. They are not flood criteria and do not indicate flooding on their own.',
    'Water levels are preliminary 6-minute data unless verified by NOAA.',
  ],
  aviation: [
    'TITAN heuristic, not an official FAA or NOAA classification.',
    'The AWC flight category describes ceiling and visibility only. TITAN infers no delays, cancellations, closures or capacity changes.',
    'TAF forecasts are shown separately and are not assessed.',
  ],
}
