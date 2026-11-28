# TITAN operational exposure rules

Rule set **TITAN-OI 1.1.0**. Implemented in `shared/intelligence/`.

These are TITAN-specific operational heuristics for awareness and planning. They are **not** official NOAA
classifications, they do not forecast events, and they estimate no probabilities. Every result shows the rules that
fired and the official products behind them.

## Levels and modes

| Level | Meaning |
| --- | --- |
| Unknown | The available evidence cannot support an assessment. Missing, stale or invalid inputs never produce Low. |
| Low | Every required input is present, current and valid, and no rule above Low fired. |
| Elevated | An official watch or advisory in scope, an NHC forecast cone over the region, or MVFR at an airport. |
| High | An official warning in scope, or IFR or LIFR at an airport. |

| Mode | Used when |
| --- | --- |
| Current | The deciding evidence is an official product in effect now or a current observation |
| Forecast | The deciding evidence is only forecast exposure: the NHC cone, or an official alert issued now that takes effect later |
| Demonstration | Any input is a recorded demonstration sample |
| Hypothetical | The result comes from a What if scenario |

**Completeness** is reported separately from the level (complete, partial or insufficient, with every missing,
stale or invalid input named). A rule that fires on valid evidence is never downgraded because an unrelated input is
missing. The result is labelled incomplete instead.

## General input rules

| ID | Rule |
| --- | --- |
| G-SCOPE | An alert counts only if one of its UGC codes is in the region scope (Hillsborough, Pinellas, Pasco and Manatee county and public zone codes). Checked again by the engine even though the backend already filters. |
| G-ACTIVE | An alert counts as current only while it is in effect: its end time, or its expiry time when no end time is given, is after the evaluation time, and its onset (or effective time) has passed. Cancellations never count. |
| G-ONSET | An in-scope alert whose onset is still in the future fires its rule with forecast basis ("taking effect later"), not as current conditions. |
| G-TIMING | An in-scope alert with no valid end or expiry time never counts as in effect. It is reported as an invalid input and blocks Low. |
| G-FRESH | Each input is judged by its own product time against its maximum age (airport observation 2 h, water level 30 min, NHC advisory 8 h, alert list 15 min after retrieval). A stale input cannot establish Low. |
| G-CACHED | A cached copy (served after a failed refresh) is used with its original times and provenance and is subject to G-FRESH. |
| G-INVALID | If a source reports records it could not read, that source cannot establish Low. |
| G-DEMO | Demonstration inputs produce Demonstration mode results, never Current ones. |

## Weather exposure (region)

| ID | Level | Mode | Fires when |
| --- | --- | --- | --- |
| W-WARN | High | Current | An active, in-scope NWS alert whose event is in the weather warning list |
| W-WATCH | Elevated | Current | An active, in-scope NWS alert whose event is in the weather watch and advisory list |
| W-CONE | Elevated | Forecast | The 5-day forecast cone of an active NHC system, from an advisory no older than 8 h, intersects the region boundary box (an approximation of the four counties, stated in the rule text and evidence) |
| W-LOW | Low | Current | No rule above fired, the alert list is fresh and complete, the storm list is fresh and complete, and every active storm's cone was evaluated (or NHC published none) |
| (otherwise) | Unknown | | Required inputs missing, stale or invalid |

Weather warning list: Tornado Warning, Severe Thunderstorm Warning, Flash Flood Warning, Flood Warning, Hurricane
Warning, Tropical Storm Warning, Extreme Wind Warning, High Wind Warning, Extreme Heat Warning, Excessive Heat Warning,
Freeze Warning, Hard Freeze Warning, Extreme Cold Warning, Wind Chill Warning.

Weather watch and advisory list: Tornado Watch, Severe Thunderstorm Watch, Flood Watch, Flash Flood Watch, Hurricane
Watch, Tropical Storm Watch, High Wind Watch, Extreme Heat Watch, Excessive Heat Watch, Freeze Watch, Hard Freeze
Watch, Extreme Cold Watch, Wind Chill Watch, Wind Advisory, Heat Advisory, Flood Advisory, Dense Fog Advisory, Frost
Advisory, Cold Weather Advisory, Wind Chill Advisory.

Not every product named Warning is equivalent. Products outside both lists are shown but trigger nothing in this rule
set, for example Red Flag Warning and Fire Weather Watch (fire weather is not an implemented domain), Special Weather
Statement, Hazardous Weather Outlook and marine products such as Small Craft Advisory (marine zones are out of scope).

**The NHC cone** is the probable track of the storm center. W-CONE is evidence of forecast exposure only. It is
never treated as a wind field, a flood boundary or a prediction of damage, and the region boundary box is an
approximation of the four counties.

## Coastal exposure (region)

| ID | Level | Mode | Fires when |
| --- | --- | --- | --- |
| C-WARN | High | Current | An active, in-scope NWS alert whose event is in the coastal warning list |
| C-WATCH | Elevated | Current | An active, in-scope NWS alert whose event is in the coastal watch and advisory list |
| C-LOW | Low | Current | No rule above fired and the alert list is fresh and complete |
| C-RESIDUAL | (none) | Context | For each tide station with a valid comparison, the observed minus predicted water level is shown as evidence. It never changes the level. |
| (otherwise) | Unknown | | Alert list missing, stale or invalid |

Coastal warning list: Storm Surge Warning, Coastal Flood Warning, High Surf Warning.
Coastal watch and advisory list: Storm Surge Watch, Coastal Flood Watch, Coastal Flood Advisory, High Surf Advisory.
Shown but not triggering: Coastal Flood Statement, Rip Current Statement, Beach Hazards Statement.

A water-level comparison is valid only when the observation and the prediction are for the same station, in feet
above MLLW, at the same 6-minute timestamp, and the observation is no older than 30 minutes. A positive residual is
not evidence of flooding, and no water-level threshold is used as a flood criterion.

## Aviation weather exposure (per airport and region)

| ID | Level | Mode | Fires when |
| --- | --- | --- | --- |
| A-LIFR, A-IFR | High | Current | The airport's latest METAR, no older than 2 h, has AWC flight category LIFR or IFR |
| A-MVFR | Elevated | Current | Flight category MVFR |
| A-VFR | Low | Current | Flight category VFR |
| (otherwise) | Unknown | | No METAR, an unrecognised category, or an observation older than 2 h |
| A-REGION | Highest airport level | Current | The region takes the highest airport level. It is Low only if every configured airport is a valid VFR report, otherwise Unknown when nothing above Low fired. |

The flight category is taken exactly as published by the Aviation Weather Center. It describes ceiling and
visibility only. TITAN infers no delays, cancellations, closures or capacity changes. TAF forecasts are shown
separately and are not assessed in this rule set.

## Operational considerations

Each fired rule adds neutral planning prompts (for example "Review outdoor work and travel plans against the official
warning"). They describe things to check, never outcomes, and make no claim of actual disruption.

## Deferred rules (data not reliable enough yet)

| Proposed rule | Why deferred |
| --- | --- |
| Water level above an official flood threshold | NOAA publishes station flood thresholds, but TITAN does not ingest them yet. No invented threshold is used. |
| TAF-based forecast aviation exposure | Needs period-by-period TAF parsing that is not implemented |
| Exact county polygon intersection for the cone | Uses the region boundary box. County polygons are not ingested. |
| Fire weather, marine and heat index domains | Not implemented sources or scope |

## What if scenarios

The What if tab applies the same rules to a copy of the current inputs with structured assumptions. An assumption
can make an assessed alert active in a configured zone, make a forecast cone intersect the region, give an airport a
flight category, or make a data source unavailable. Each assumption is validated against the same allowlists as live
data.

- Results are labelled Hypothetical, and hypothetical evidence is marked as such.
- The baseline is the snapshot captured when the scenario runs. The result shows its time and identifier, and warns
  when live data has changed since.
- Scenarios never change live data, the header status, the current assessments or any official product. Nothing is
  saved, and the assistant refuses hypothetical snapshots.

## Comparing levels

Unknown is a state of knowledge, not a severity. A change from any level to Unknown is reported as "can no longer be
assessed", never as lowered or improved, and a change from Unknown is reported as "can now be assessed".

## Provenance

Every assessment set reports whether its inputs were live, demonstration, empty or mixed. Mixed only occurs during a
mode transition and is never interpreted as either.

## Versioning

The rule set version is reported with every result. Any change to lists, thresholds or logic changes the version and
this document.

| Version | Change |
| --- | --- |
| 1.0.0 | Initial rule set |
| 1.1.0 | Alerts without valid timing no longer count as in effect (G-TIMING). Alerts with a future onset give forecast exposure (G-ONSET). Cone rule text names the boundary box approximation. |
