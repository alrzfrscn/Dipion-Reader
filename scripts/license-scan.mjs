#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @typedef {{ name: string, version: string, license: string, banned: string[], reason: string }} LicenseViolation */
/** @typedef {{ name: string, version: string, license: string }} LicenseRecord */

export const DEFAULT_BANNED = ['AGPL', 'GPL', 'SSPL', 'UNKNOWN'];

/**
 * Normalize a package.json license field into a string.
 * Handles string, {type}, array, and missing values.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeLicense(value) {
  if (value == null) return 'UNKNOWN';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? 'UNKNOWN' : trimmed;
  }
  if (Array.isArray(value)) {
    const parts = value.map((v) => normalizeLicense(v)).filter((v) => v !== 'UNKNOWN');
    return parts.length > 0 ? parts.join(' OR ') : 'UNKNOWN';
  }
  if (typeof value === 'object') {
    const record = /** @type {{ type?: unknown, name?: unknown, license?: unknown }} */ (value);
    const candidate = record.type ?? record.name ?? record.license;
    return normalizeLicense(candidate);
  }
  return 'UNKNOWN';
}

/**
 * Determine which banned categories apply to a license identifier.
 * GPL-family is flagged conservatively (includes LGPL) because AGPL/GPL are banned.
 * @param {string} license
 * @param {string[]} banned
 * @returns {string[]}
 */
export function getBannedMatches(license, banned = DEFAULT_BANNED) {
  const normalized = normalizeLicense(license);
  const upper = normalized.toUpperCase();
  const bannedSet = new Set(banned.map((b) => b.toUpperCase()));
  /** @type {string[]} */
  const matches = [];

  if (bannedSet.has('UNKNOWN')) {
    if (upper === 'UNKNOWN' || upper === 'UNLICENSED' || upper === 'NONE') {
      matches.push('UNKNOWN');
    }
  }

  if (bannedSet.has('AGPL') && /\bAGPL(?:[-\s]|$|v?\d)/i.test(normalized)) {
    matches.push('AGPL');
  }

  // SSPL (Server Side Public License) is distinct from GPL-family.
  if (bannedSet.has('SSPL') && /\bSSPL(?:[-\s]|$|v?\d)/i.test(normalized)) {
    matches.push('SSPL');
  }

  // GPL check: match GPL/LGPL tokens. Conservative: LGPL is GPL-family and flagged.
  if (bannedSet.has('GPL')) {
    const hasGplToken = /(?<!A)\b(?:L?GPL)(?:[-\s]|$|v?\d)/i.test(normalized);
    if (hasGplToken) {
      matches.push('GPL');
    }
  }

  return [...new Set(matches)];
}

/**
 * Read a dependency's license from node_modules/<name>/package.json.
 * @param {string} pkgName
 * @param {string} nodeModulesDir
 * @returns {string}
 */
function readJsonFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw);
}

export function readNodeModuleLicense(pkgName, nodeModulesDir) {
  const pkgPath = path.join(nodeModulesDir, ...pkgName.split('/'), 'package.json');
  if (!fs.existsSync(pkgPath)) return 'UNKNOWN';
  try {
    const parsed = readJsonFile(pkgPath);
    return normalizeLicense(parsed.license ?? parsed.licenses);
  } catch {
    return 'UNKNOWN';
  }
}

/**
 * Scan dependencies for banned licenses.
 * @param {{
 *   pkgJson: { dependencies?: Record<string, string>, devDependencies?: Record<string, string> },
 *   resolveLicense: (name: string, version: string) => string,
 *   banned?: string[],
 *   includeDevDependencies?: boolean,
 * }} options
 * @returns {{ violations: LicenseViolation[], checked: LicenseRecord[], banned: string[] }}
 */
export function scanPackage(options) {
  const {
    pkgJson,
    resolveLicense,
    banned = DEFAULT_BANNED,
    includeDevDependencies = true,
  } = options;

  const deps = { ...(pkgJson.dependencies ?? {}) };
  if (includeDevDependencies) {
    Object.assign(deps, pkgJson.devDependencies ?? {});
  }

  /** @type {LicenseViolation[]} */
  const violations = [];
  /** @type {LicenseRecord[]} */
  const checked = [];

  const names = Object.keys(deps).sort();
  for (const name of names) {
    const version = deps[name];
    const license = normalizeLicense(resolveLicense(name, version));
    checked.push({ name, version, license });
    const matches = getBannedMatches(license, banned);
    if (matches.length > 0) {
      violations.push({
        name,
        version,
        license,
        banned: matches,
        reason: `Banned license (${matches.join(', ')}): ${license}`,
      });
    }
  }

  return { violations, checked, banned: [...banned] };
}

/**
 * Format scan result for console output.
 * @param {{ violations: LicenseViolation[], checked: LicenseRecord[] }} result
 * @returns {string}
 */
export function formatScanResult(result) {
  const lines = [];
  lines.push(`License scan: checked ${result.checked.length} package(s).`);
  if (result.violations.length === 0) {
    lines.push('No banned licenses found.');
    return lines.join('\n');
  }
  lines.push(`Found ${result.violations.length} banned/unknown license(s):`);
  for (const v of result.violations) {
    lines.push(`- ${v.name}@${v.version}: ${v.license} [${v.banned.join(', ')}]`);
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const args = { packagePath: 'package.json', nodeModulesDir: 'node_modules' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--package' && argv[i + 1]) {
      args.packagePath = argv[++i];
    } else if (arg === '--node-modules' && argv[i + 1]) {
      args.nodeModulesDir = argv[++i];
    }
  }
  return args;
}

export function runCli(argv = process.argv.slice(2), cwd = process.cwd()) {
  const args = parseArgs(argv);
  const packagePath = path.resolve(cwd, args.packagePath);
  const nodeModulesDir = path.resolve(cwd, args.nodeModulesDir);

  if (!fs.existsSync(packagePath)) {
    console.error(`license-scan: package.json not found: ${packagePath}`);
    return 1;
  }

  const pkgJson = readJsonFile(packagePath);
  const result = scanPackage({
    pkgJson,
    resolveLicense: (name) => readNodeModuleLicense(name, nodeModulesDir),
  });

  const report = formatScanResult(result);
  if (result.violations.length > 0) {
    console.error(report);
    return 1;
  }
  console.log(report);
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  process.exitCode = runCli();
}
