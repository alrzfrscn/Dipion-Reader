#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const steps = [
  { name: 'test:contracts', command: 'npm run test:contracts' },
  { name: 'authoring-core tests', command: 'npx vitest run tests/authoring-core' },
  { name: 'license scan', command: `"${process.execPath}" scripts/license-scan.mjs` },
];

for (const step of steps) {
  console.log(`\n==> ${step.name}`);
  const result = spawnSync(step.command, {
    cwd: root,
    stdio: 'inherit',
    shell: true,
  });

  if (result.error) {
    console.error(`Failed to start ${step.name}: ${result.error.message}`);
    process.exit(1);
  }

  const status = result.status ?? 1;
  if (status !== 0) {
    console.error(`\nFAILED: ${step.name} (exit code ${status})`);
    process.exit(status);
  }
}

console.log('\nAll authoring-core checks passed.');