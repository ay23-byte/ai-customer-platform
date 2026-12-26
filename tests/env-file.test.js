import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseDotEnv, loadDotEnv } from '../scripts/env-file.mjs';

describe('parseDotEnv', () => {
  it('parses plain, quoted, exported and commented values', () => {
    const parsed = parseDotEnv([
      '# comment',
      'A=1',
      'export B=two',
      'C="quoted value"',
      "D='single quoted'",
      'E=unquoted # trailing comment',
      'EMPTY=',
      'NO_EQUALS_LINE',
      'BAD-KEY=x',
    ].join('\n'));
    expect(parsed).toEqual({ A: '1', B: 'two', C: 'quoted value', D: 'single quoted', E: 'unquoted', EMPTY: '' });
  });

  it('tolerates BOM and CRLF (Windows editors)', () => {
    const parsed = parseDotEnv('﻿A=1\r\nB=2\r\n');
    expect(parsed).toEqual({ A: '1', B: '2' });
  });

  it('unescapes \\n in double-quoted values', () => {
    expect(parseDotEnv('A="line1\\nline2"').A).toBe('line1\nline2');
  });
});

describe('loadDotEnv', () => {
  const dirs = [];
  afterEach(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
    delete process.env.ENVFILE_TEST_A;
    delete process.env.ENVFILE_TEST_B;
  });

  it('loads a .env file without overriding real environment', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'envfile-'));
    dirs.push(dir);
    writeFileSync(path.join(dir, '.env'), 'ENVFILE_TEST_A=fromfile\nENVFILE_TEST_B=fromfile\n');
    process.env.ENVFILE_TEST_B = 'real-env-wins';
    const loaded = loadDotEnv(dir);
    expect(process.env.ENVFILE_TEST_A).toBe('fromfile');
    expect(process.env.ENVFILE_TEST_B).toBe('real-env-wins');
    expect(loaded).toBe(1);
  });

  it('missing .env is not an error (fresh clone)', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'envfile-'));
    dirs.push(dir);
    expect(loadDotEnv(dir)).toBe(0);
  });
});
