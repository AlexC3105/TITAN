# Accessibility

TITAN targets WCAG 2.2 level AA for the workflows it implements. This is a target, not a conformance claim.
Automated checks cover only part of WCAG, and no assessment with assistive technology users has been done.

## What is in place

- **Keyboard.** Every control is reachable with Tab in a logical order. A "Skip to main content" link is the first stop.
  The Impact views are WAI-ARIA tabs (arrow keys, Home and End). Focus is always visible (2 px outline).
- **Map without a pointer.** Below each map is a "Plotted items" list with every item drawn on the map, its value in
  words and a "Show on map" button that centres and highlights it in either renderer. It is built from the same data as
  the markers, so the two cannot disagree. The compatibility map pans with the arrow keys and zooms with plus and minus.
  The interactive map uses MapLibre's keyboard controls, and its storm markers are focusable buttons.
- **Legend and attribution.** The legend sits below the map, collapsed by default on narrow screens, so it never
  covers markers, controls or attribution. Every colour in the legend and on the map has a text label.
- **Screen readers.** Landmarks (header, navigation, main), labelled form controls, named icon buttons, table headers
  and live regions for results: the map item shown, scenario run and cleared, briefing ready, cancelled or failed.
- **Assessments.** Levels are words with distinct shapes, never colour alone. Long evidence lists show the first items
  with a "Show all" button, and the section heading always gives the total.
- **Responsive.** Layouts work from 320 px. On narrow screens, tables become stacked cards (airports, water levels,
  data sources, scenario comparison).
- **Reduced motion.** With the system setting on, transitions are removed and map moves happen without animation.
- **Readable, scalable text.** Data states, completeness, limitations, source attribution and assistant messages are at
  least 12 px at the default browser font size, in `rem` units, so they grow with the user's font size setting. Map
  marker labels and the bottom navigation use 11 px (also in `rem`). Every map value is repeated at 12 px in the
  plotted items list.

## Automated checks (`npm run e2e`)

- axe-core with the WCAG 2.0, 2.1 and 2.2 A and AA rule sets plus best practices, on every route at desktop and phone
  widths and in these states: scenario result, briefing shown, demonstration mode and all sources failing. Critical
  and serious findings fail the run.
- Keyboard workflows with real key presses: skip link, navigation, evidence inspection, map inspection in both
  renderers, scenario creation and reset, assistant enablement, briefing generation and cancellation.
- No horizontal overflow on any route at 320, 390, 768, 1024 and 1440 px. Map controls, notices and attribution do not
  overlap.

## Manual checks (2026-11-28)

Done in headless Chrome with DevTools tools, not with a screen reader. Evidence:
`accessibility-manual-aids.json` in the internal evidence folder.

| Check | Result |
| --- | --- |
| Reduced motion emulated | Transitions computed at 0.01 ms. Map moves use no animation. |
| Text spacing (WCAG 1.4.12) at 390 px | No visible text clipped or overflowing. The only clipped elements are visually hidden screen reader labels. |
| 200 % zoom on a 1280 px window (640 CSS px) | No horizontal scrolling on any route. |
| Accessibility tree, all main routes | Every button, link, checkbox, select and tab has an accessible name. |
| Language and title | `lang="en"`, page title present. |
| Focus order | Follows the visual order, sidebar then content. Focus moves to Cancel while a briefing runs and back to Generate after. |
| Text size (390 and 1440 px, main routes) | 0 to 5 % of visible text is below 12 px (map marker labels only). No state or warning text below 12 px. |
| User default font size doubled | At most 1 % of text does not scale. No horizontal overflow. |

## Not yet verified

- Testing with VoiceOver, NVDA or JAWS, and with real users of assistive technology. VoiceOver is available on the
  development Mac but has never been set up there, and scripting it would need system settings to be changed, so it
  was not run. NVDA and JAWS need Windows.
- Windows high contrast (forced colours) mode.
- The MapLibre canvas itself is not described to screen readers. The plotted items list is the text equivalent.
