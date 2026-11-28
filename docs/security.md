# Security boundaries and accepted risks

TITAN is a local, single-user prototype. Its security design assumes it runs on the user's own computer and is
reached only from that computer.

## Boundaries

| Boundary | Control |
| --- | --- |
| Network exposure | The app and its API bind to `127.0.0.1`. The API answers only requests whose Host is `localhost`, `127.0.0.1` or `[::1]`, which blocks DNS rebinding. |
| Other websites | No CORS headers and `Cross-Origin-Resource-Policy: same-origin`. The assistant endpoint additionally requires an Origin equal to the page's own origin, a same-origin fetch, a JSON body and a size limit. |
| Upstream requests | HTTPS only, five allowlisted NOAA hosts, no redirects, timeouts, response size limits, cooldown after rate limiting. Fixed routes with no query parameters. |
| Storm archives | Only the expected shapefile members are unzipped, with archive, entry and total size limits. |
| Static files | Path traversal, encoded separators, NUL bytes and dot-files are refused. Production pages carry a Content Security Policy without inline scripts, plus `frame-ancestors 'none'`, `nosniff` and `no-referrer`. |
| Browser storage | Only display preferences. Demonstration mode, scenarios and briefings are never stored. The service worker never caches API responses. |
| Local model | Fixed endpoint (`127.0.0.1:11434`) and model. The model selects identifiers only, an independent validator checks every selection, and all text is written by TITAN's templates. See [assistant.md](assistant.md). |

## Snapshot trust boundary

The browser computes the assessments. When it asks for a briefing, the backend checks the snapshot for consistency
with TITAN's rule table, alert timing, tide arithmetic, provenance and age. It does **not** authenticate the facts
against NOAA. A snapshot fabricated on the same computer that is consistent with itself would be accepted. The full
list of checks is in [assistant.md](assistant.md#trust-boundary-for-the-snapshot).

## Accepted risks (owner decisions, 2026-11-28)

| Risk | Decision and conditions |
| --- | --- |
| Self-consistent fabricated snapshots are accepted | Accepted only for the local, single-user model. Conditions: loopback-only binding, no shared authoritative state, no stored or published briefings, no external inference, and the disclosure above. Any hosted, multi-user or shared version needs a new security review and server-side assessment. |
| One briefing at a time for all clients | Accepted as intentional protection of local hardware. A second request receives a clear "already being generated" message and cannot affect the first. |
| Two moderate advisories in build tooling | Accepted for this release, without overrides or downgrades. Reopen if dependency versions, build inputs or deployment scope change. Details below. |

## Dependency advisories

`npm audit --omit=dev` reports no advisories in the packages shipped to the browser or used by the local server at
run time. The full audit reports four entries that represent two advisories, all in the build-time service worker
generator:

| Advisory | Package | Path | Exposure |
| --- | --- | --- | --- |
| [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) | glob 11.1.0 | vite-plugin-pwa 2.0.0 → workbox-build 7.4.1 → glob | Runs during `npm run build` only, on fixed file patterns over `dist/`. Nothing from it is shipped. |
| [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) | minimatch 10.2.6 and 5.1.9 | the same chain, also through ejs, jake and filelist | Same |

The other two entries (`workbox-build`, `vite-plugin-pwa`) are the parents of the same advisories. Fixed releases of
glob and minimatch exist, but the latest workbox-build still requires glob 11. The available options are an npm
`overrides` entry, which is untested, or a major downgrade of vite-plugin-pwa. Neither was applied.

Build-time code still runs with the developer's privileges. Mitigations:

- The lockfile pins every package with an integrity hash.
- All packages have verified npm registry signatures (`npm audit signatures`).
- Installation works with `npm ci --ignore-scripts` (see [testing.md](testing.md)).
- CI uses a read-only token, no secrets and actions pinned to commit SHAs.

`workbox-build` depends on a community fork of a Rollup plugin (`@trickfilm400/rollup-plugin-off-main-thread`,
pre-release 3.0.0-pre1, Apache-2.0, single maintainer). It runs only while the service worker is built.

## Review status

The code was reviewed in a separate, independent session using the same AI-assisted development process. Its
findings were corrected and re-tested. That review is not an external professional security audit, and TITAN carries
no security certification.
