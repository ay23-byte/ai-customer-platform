# ResolveAI — buyer handover verification refresh

Base reviewed: main at `7c95edde148eaa371d7ada0842d5fa4d0c16a230`.
All 337 tracked blobs were retrieved and verified against their Git blob
hashes. The base GitHub CI run 51941908301 was successful. This is a
release-engineering review, not an independent penetration test or a
statement of commercial ownership.

## Concrete release blockers addressed

| Finding | Resolution |
|---|---|
| Buyer archives copied working-directory files; a local backup or changed document could be included, and the stated commit could be wrong. | Both entry points now stage the exact Git commit, reject known private/generated paths/non-regular files, and build secondary documentation copies from that snapshot. Regression covers both formats. |
| Main README and several handover docs still named migrations 0001–0006 or 0001–0011. | Updated fresh-install scope to 0012; warned against replaying historical migrations on an upgraded installation. |
| Package manifest described an old archive and packaging changed a tracked document. | Generated manifest lives next to the buyer archive; historical manifest excluded from new source snapshot; tar checksum file produced. |
| Demonstration workspace required sign-in despite being purely synthetic. | Explicit `/?preview=demo` loads only the sample component without mounting authentication or API-backed pages. Normal application routes remain protected. |
| Container build did not pass the browser's public configuration at build time; broad build context included local files. | Explicit browser-safe build arguments and allowlisted Docker context. Container build/health check is now a CI job. |
| Browser evidence depended entirely on authenticated staging. | A separate credential-free Chromium job captures three preview viewports, asserts no API requests/overflow and verifies return to the normal auth gate. It does not replace authenticated staging. |

## Evidence status

- Local dependency audit: 0 reported vulnerabilities.
- All 12 migrations parse successfully with pglast.
- Release isolation regression: both archive formats passed, including
  checksum verification, committed documentation, and rejection of a tracked
  environment file.
- 401/401 application tests passed (37 files), including three preview
  regressions, after bounding workers and scoping slow Inbox jsdom queries
  to the reply form. Production build passed; lint 0 errors (186 warnings).
- Database runtime: previous main CI/evidence remains authoritative
  (116 recorded checks after 0012). The current local re-run could not
  start pgserver because AF_UNIX sockets are blocked by the environment.
  The first PR CI run 51943572535 independently passed all 116 checks.
- Browser: current local execution blocked by missing Chromium binary and
  download ECONNRESET. The first PR CI run 51943572535 passed the Chromium smoke at 390, 768
  and 1440 px with screenshots, no API requests/overflow and auth gate intact.
- Docker: no Docker binary available locally. The first PR CI run 51943572535 passed Docker build and health/SPA smoke.
- No live customer data, accounts, payments or external service
  credentials were accessed or configured during this review.

## Remaining acceptance gates

1. Require all checks green on the final PR head; review the generated
   screenshots (the first PR run has already passed its Linux, PostgreSQL,
   preview and Docker checks).
2. Authorized operator: verify deployment, authentication, cross-workspace
   access denial, knowledge ingestion, actual cited answer, escalation,
   ticket lifecycle and widget on disposable staging. Live AI quality and
   connector availability are not proven by mocked tests.
3. Capture the authenticated product pages/video from a disposable sample
   workspace (not personal data); distinguish the standalone preview and
   simulated metrics from live operation.
4. Owner/guardian and qualified counsel review of transfer rights, brand,
   licence, eligibility and any transaction. No licence or sale terms were
   chosen for the owner. No third-party account or private key is included.

The repository is pre-revenue. It is a source-code release candidate with
documented limitations, not a claim of production readiness or a guaranteed
sale. Keep current CI and generated archive manifests with the handover.
