#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// This command changes node_modules, not manifests or locks. Use a disposable checkout.
const root = fileURLToPath(new URL('..', import.meta.url));
const [rangeArg, ...extra] = process.argv.slice(2);
// --canary serves the weekly canary run only: it tracks the current registry
// latest outside the reviewed selector list. Blocking matrix lanes keep reviewed selectors.
const canary = rangeArg === '--canary';
const range = canary ? 'latest' : rangeArg;
if ((!canary && (range !== '1.0.0' && range !== '1.11.0' && range !== '1.12.0' && !/^~1\.(?:[0-9]|1[0-2])\.0$/.test(range))) || extra.length) {
  throw new Error('Usage: node scripts/check-pi-compatibility.js <1.0.0, 1.11.0, 1.12.0, or ~1.0.0 through ~1.12.0>, or --canary for the registry latest');
}
const npmJson = args => JSON.parse(execFileSync('npm', args, { cwd: root, encoding: 'utf8' }) || '{}');
const versions = npmJson(['view', `@earendil-works/pi-coding-agent@${range}`, 'version', '--json']);
const version = Array.isArray(versions) ? versions.at(-1) : versions;
if (canary) {
  if (typeof versions !== 'string' || !/^\d+\.\d+\.\d+$/.test(versions)) throw new Error('No stable Pi version matches latest');
  // Record the install target before any later step can fail.
  if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `CANARY_VERSION=${version}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Pi canary target: ${version}\n`);
}
const dependencies = npmJson(['view', `@earendil-works/pi-coding-agent@${version}`, 'dependencies', '--json']);
// Older hosts use caret ranges for sibling packages. Pin the complete release
// cohort so the reviewed lockfile cannot leave a newer agent/codemode underneath them.
const cohort = new Map([['@earendil-works/pi-coding-agent', dependencies]]);
for (const siblingDependencies of cohort.values()) {
  for (const name of Object.keys(siblingDependencies).filter(name => name.startsWith('@earendil-works/'))) {
    if (!cohort.has(name)) cohort.set(name, npmJson(['view', `${name}@${version}`, 'dependencies', '--json']));
  }
}
execFileSync('npm', ['install', '--no-save', '--package-lock=false', '--ignore-scripts', '--no-audit', '--no-fund',
  ...[...cohort.keys()].map(name => `${name}@${version}`), `typebox@${dependencies.typebox}`],
{ cwd: root, stdio: 'inherit' });
for (const name of [...cohort.keys(), 'typebox']) {
  const installed = JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8'));
  console.log(`Pi compatibility ${canary ? 'canary' : range}: ${name} ${installed.version}`);
  if (name !== 'typebox' && installed.version !== version) throw new Error(`Unexpected ${name} resolution`);
}
// Required lanes must execute their suites, not silently skip or omit them.
const checked = new Set();
function requireSuite(file, label, subtest, env = process.env) {
  const output = execFileSync(process.execPath, ['--test', '--test-reporter=tap', join(root, 'adapters/pi/test', file)],
    { cwd: root, encoding: 'utf8', env });
  process.stdout.write(output);
  if (!subtest.test(output) || !/^# skipped 0$/m.test(output) || !/^# pass [1-9]\d*$/m.test(output)) {
    throw new Error(`Required Pi ${label} coverage was skipped or empty`);
  }
  checked.add(file);
}
if (process.env.NMNM_PI_REQUIRE_THREADING_TESTS === '1') {
  requireSuite('host-threading.test.js', 'threading', /^# Subtest: Pi threading /m);
}
if (process.env.NMNM_PI_REQUIRE_NATIVE_TESTS === '1') {
  const hostDir = join(root, 'node_modules/@earendil-works/pi-coding-agent');
  const host = JSON.parse(readFileSync(join(hostDir, 'package.json'), 'utf8'));
  requireSuite('native-compaction.test.js', 'native', /^# Subtest: native Pi /m,
    { ...process.env, NMNM_PI_NATIVE: join(hostDir, host.bin.pi) });
}
const tests = readdirSync(join(root, 'adapters/pi/test')).filter(name => name.endsWith('.test.js') && !checked.has(name))
  .map(name => join(root, 'adapters/pi/test', name));
execFileSync(process.execPath, ['--test', '--test-skip-pattern=^development host version ', ...tests],
  { cwd: root, stdio: 'inherit' });
