// Minimal .env loader for the standalone servers (dev adapter + production
// server). No dependencies; never overrides variables already set in the
// real environment; tolerates missing files, BOMs and CRLF line endings
// (Windows editors). Returns the number of variables loaded — never values.
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

export function parseDotEnv(content) {
  const out = {};
  const text = String(content).replace(/^﻿/, '');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const withoutExport = line.startsWith('export ') ? line.slice(7) : line;
    const eq = withoutExport.indexOf('=');
    if (eq <= 0) continue;
    const key = withoutExport.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = withoutExport.slice(eq + 1).trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
      if (rawLine.includes('"')) value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r');
    } else {
      // unquoted: inline comment starts at " #"
      const hash = value.indexOf(' #');
      if (hash !== -1) value = value.slice(0, hash).trim();
    }
    out[key] = value;
  }
  return out;
}

export function loadDotEnv(dir = process.cwd()) {
  const file = path.join(dir, '.env');
  if (!existsSync(file)) return 0;
  let parsed;
  try {
    parsed = parseDotEnv(readFileSync(file, 'utf8'));
  } catch {
    return 0;
  }
  let loaded = 0;
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
      loaded += 1;
    }
  }
  return loaded;
}
