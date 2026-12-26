# Dependency Security Report (Phase 06.16)

Authoritative inventory: `docs/SOFTWARE_BILL_OF_MATERIALS.json`
(regenerate anytime with `npm run sbom`). License review:
LICENSE_INVENTORY.md.

## Direct dependencies (runtime)

| Package | Role | Security note |
|---|---|---|
| `@supabase/supabase-js` ^2.99.1 | DB + Auth client | Remote token verification used (SEC-17); keep current — auth surface |
| `react`, `react-dom` | UI | No HTML-injection sinks in `src/` (audited Phase 06) |
| `react-router-dom` | declared | **Unused for routing** (pushState in `src/App.tsx`) — removal candidate to shrink surface |
| `framer-motion`, `lucide-react` | UI/animation/icons | presentation only |
| `tailwindcss`, `@tailwindcss/vite` | styling (build-time) | — |
| `mammoth` | DOCX → HTML/text extraction | **Untrusted-file parser** — highest patch priority; input + extraction caps applied (SEC-06) |
| `pdf-parse` | PDF text extraction | **Untrusted-file parser** — same priority |

Development dependencies (TypeScript, Vite, Vitest, ESLint + plugins,
type packages) are inventoried in the SBOM with `scope: development` /
`dev: true`; they never ship to production (Docker runtime stage installs
production deps only).

## Audit posture (Phase 06 run)

- `npm audit` — **0 vulnerabilities at every severity** (including
  `--audit-level=high` gate).
- `npm ci --ignore-scripts` from the committed lockfile: reproducible
  installs, install scripts disabled (supply-chain hardening).
- SBOM: 394 components (direct runtime/dev + transitive), **0 unresolved
  licenses** in lockfile metadata.
- CI (`.github/workflows/ci.yml`) runs install-from-lockfile, typecheck,
  lint, tests, build, SQL checks, Postgres verification, secret scan, and
  dependency audit on Ubuntu + Windows + Postgres jobs; actions are
  SHA-pinned (SEC-20), workflow permissions are `contents: read`.

## Maintenance policy

1. Monthly (minimum): `npm audit`; apply patch/minor updates within
   semver; regenerate SBOM; run the full validation battery
   (typecheck → lint → test → build → check-sql → verify-postgres →
   verify-integrations).
2. Prioritize `mammoth`/`pdf-parse` and `@supabase/supabase-js` updates —
   they process untrusted files / tokens.
3. Any new direct dependency: add to LICENSE_INVENTORY.md, note its data
   surface here, and re-run the secret/audit scans before merge.
4. Remove `react-router-dom` when convenient (dead weight = attack surface).
5. Base images (`node:22-alpine`, `pgvector/pgvector:pg16`) are tag-pinned;
   digest-pin them before distributing images commercially (THREAT_MODEL.md).
