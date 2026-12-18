import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_BANNED,
  formatScanResult,
  getBannedMatches,
  normalizeLicense,
  readNodeModuleLicense,
  scanPackage,
} from '../../scripts/license-scan.mjs';

describe('license-scan', () => {
  it('normalizes license shapes and missing values to UNKNOWN', () => {
    expect(normalizeLicense('MIT')).toBe('MIT');
    expect(normalizeLicense({ type: 'Apache-2.0' })).toBe('Apache-2.0');
    expect(normalizeLicense([{ type: 'MIT' }, { type: 'BSD-2-Clause' }])).toBe('MIT OR BSD-2-Clause');
    expect(normalizeLicense(undefined)).toBe('UNKNOWN');
    expect(normalizeLicense('')).toBe('UNKNOWN');
  });

  it('flags banned license categories (AGPL, GPL, SSPL, UNKNOWN)', () => {
    expect(getBannedMatches('AGPL-3.0-only')).toEqual(['AGPL']);
    expect(getBannedMatches('GPL-3.0-or-later')).toEqual(['GPL']);
    expect(getBannedMatches('LGPL-2.1-only')).toEqual(['GPL']);
    expect(getBannedMatches('SSPL-1.0')).toEqual(['SSPL']);
    expect(getBannedMatches('UNKNOWN')).toEqual(['UNKNOWN']);
    expect(getBannedMatches(undefined as unknown as string)).toEqual(['UNKNOWN']);
  });

  it('does not flag common permissive licenses', () => {
    for (const license of ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'CC0-1.0']) {
      expect(getBannedMatches(license)).toEqual([]);
    }
  });

  it('scans dependencies and devDependencies using an injected resolver', () => {
    const pkgJson = {
      dependencies: {
        ok: '^1.0.0',
        badgpl: '^2.0.0',
      },
      devDependencies: {
        badsspl: '^3.0.0',
        missing: '^4.0.0',
      },
    };

    const licenses: Record<string, string> = {
      ok: 'MIT',
      badgpl: 'GPL-2.0',
      badsspl: 'SSPL-1.0',
      missing: 'UNKNOWN',
    };

    const result = scanPackage({
      pkgJson,
      banned: DEFAULT_BANNED,
      resolveLicense: (name) => licenses[name],
    });

    expect(result.checked).toHaveLength(4);
    expect(result.violations.map((v) => v.name)).toEqual(['badgpl', 'badsspl', 'missing']);
    expect(result.violations.find((v) => v.name === 'badgpl')?.banned).toContain('GPL');
    expect(result.violations.find((v) => v.name === 'badsspl')?.banned).toContain('SSPL');
    expect(result.violations.find((v) => v.name === 'missing')?.banned).toContain('UNKNOWN');

    const report = formatScanResult(result);
    expect(report).toContain('Found 3 banned/unknown license(s)');
    expect(report).toContain('badgpl@^2.0.0');
  });

  it('reads license from node_modules/<pkg>/package.json', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'license-scan-'));
    try {
      const pkgDir = path.join(tmp, 'node_modules', 'demo-pkg');
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(
        path.join(pkgDir, 'package.json'),
        JSON.stringify({ name: 'demo-pkg', version: '1.0.0', license: 'AGPL-3.0' }),
        'utf8',
      );

      const bomDir = path.join(tmp, 'node_modules', 'bom-pkg');
      fs.mkdirSync(bomDir, { recursive: true });
      fs.writeFileSync(
        path.join(bomDir, 'package.json'),
        '\uFEFF' + JSON.stringify({ name: 'bom-pkg', version: '1.0.0', license: 'MIT' }),
        'utf8',
      );

      expect(readNodeModuleLicense('demo-pkg', path.join(tmp, 'node_modules'))).toBe('AGPL-3.0');
      expect(readNodeModuleLicense('bom-pkg', path.join(tmp, 'node_modules'))).toBe('MIT');
      expect(readNodeModuleLicense('missing-pkg', path.join(tmp, 'node_modules'))).toBe('UNKNOWN');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('returns clean result when no banned licenses are present', () => {
    const result = scanPackage({
      pkgJson: { dependencies: { a: '1.0.0' }, devDependencies: { b: '2.0.0' } },
      resolveLicense: (name) => ({ a: 'MIT', b: 'Apache-2.0' }[name] ?? 'UNKNOWN'),
    });
    expect(result.violations).toEqual([]);
    expect(formatScanResult(result)).toContain('No banned licenses found.');
  });
});
