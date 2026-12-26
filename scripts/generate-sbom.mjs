#!/usr/bin/env node
// Generate docs/SOFTWARE_BILL_OF_MATERIALS.json from package-lock.json
// (Phase 06.16). Deterministic ordering; includes license assertions from
// the lockfile where present ("NOASSERTION" otherwise — verify manually
// against docs/LICENSE_INVENTORY.md before sale).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

const rootEntry = lock.packages[''] || {};
const directRuntime = new Set(Object.keys(rootEntry.dependencies || pkg.dependencies || {}));
const directDev = new Set(Object.keys(rootEntry.devDependencies || pkg.devDependencies || {}));

function nameOf(key) {
  const m = /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(key);
  return m ? m[1] : key;
}

const packages = Object.entries(lock.packages)
  .filter(([key]) => key.startsWith('node_modules/'))
  .map(([key, meta]) => {
    const name = nameOf(key);
    const scope = directRuntime.has(name) ? 'runtime' : directDev.has(name) ? 'development' : 'transitive';
    return {
      name,
      version: meta.version || null,
      license: meta.license || 'NOASSERTION',
      scope,
      dev: Boolean(meta.dev),
      resolved: meta.resolved || null,
      integrity_present: Boolean(meta.integrity),
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name) || String(a.version).localeCompare(String(b.version)));

const sbom = {
  bom_format: 'ResolveAI custom JSON (SPDX-ecosystem aligned fields)',
  spec_version: '1.0',
  serial_number_note: 'Regenerate with: npm run sbom',
  generated_at: new Date().toISOString(),
  generated_by: 'scripts/generate-sbom.mjs',
  application: {
    name: pkg.name,
    version: pkg.version,
    runtime: `Node.js >=${(pkg.engines?.node || '20').replace(/[^0-9.]/g, '')}`,
    lockfile_version: lock.lockfileVersion,
  },
  components: packages,
  summary: {
    total_components: packages.length,
    runtime_direct: packages.filter((p) => p.scope === 'runtime').length,
    development_direct: packages.filter((p) => p.scope === 'development').length,
    transitive: packages.filter((p) => p.scope === 'transitive').length,
    unresolved_licenses: packages.filter((p) => p.license === 'NOASSERTION').map((p) => `${p.name}@${p.version}`),
  },
};

const out = path.join(root, 'docs/SOFTWARE_BILL_OF_MATERIALS.json');
writeFileSync(out, JSON.stringify(sbom, null, 2) + '\n');
console.log(`SBOM written: ${out} (${packages.length} components, ${sbom.summary.unresolved_licenses.length} unresolved licenses)`);
