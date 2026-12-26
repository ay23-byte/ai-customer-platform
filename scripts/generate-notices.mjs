#!/usr/bin/env node
// Generate THIRD_PARTY_NOTICES.md from docs/SOFTWARE_BILL_OF_MATERIALS.json.
// Regenerate after `npm run sbom` whenever dependencies change:
//   npm run sbom && node scripts/generate-notices.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const sbom = JSON.parse(readFileSync(path.join(root, 'docs/SOFTWARE_BILL_OF_MATERIALS.json'), 'utf8'));
const comps = [...sbom.components].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
const byLicense = new Map();
for (const c of comps) {
  const lic = c.license || 'unknown';
  if (!byLicense.has(lic)) byLicense.set(lic, []);
  byLicense.get(lic).push(c);
}
const lines = [];
lines.push('# Third-Party Notices — ResolveAI', '');
lines.push(`Generated from \`docs/SOFTWARE_BILL_OF_MATERIALS.json\` (application **${sbom.application?.name} ${sbom.application?.version}**; ${comps.length} components). Regenerate with \`npm run sbom && node scripts/generate-notices.mjs\`.`, '');
lines.push('ResolveAI\'s own source code is original work created for this product; ownership/licensing of the application itself is **not** asserted here — see `docs/ASSET_OWNERSHIP_INVENTORY.md` and `docs/LICENSE_INVENTORY.md`. No LICENSE file ships with the repository yet: the owner must choose licensing terms before commercial distribution (Phase 08 flag F-08-03).', '');
lines.push('## Redistribution obligations', '');
lines.push('Most components are MIT/ISC/BSD-family: redistribution must retain the copyright notice and license text found in each package (`node_modules/<pkg>/LICENSE*`, and the registry tarball). Apache-2.0 components additionally require retaining NOTICE files where present. Keep this file and the SBOM with any redistributed archive.', '');
for (const [lic, list] of [...byLicense.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  lines.push(`## ${lic} (${list.length})`, '');
  for (const c of list) lines.push(`- ${c.name}@${c.version} <span style="color:#888">(${c.scope}${c.dev ? ', dev-only' : ''})</span>`);
  lines.push('');
}
writeFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), lines.join('\n'));
console.log(`THIRD_PARTY_NOTICES.md written: ${comps.length} components across ${byLicense.size} license identifiers`);
