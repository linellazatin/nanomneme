#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const [generation, version, host, ...extra] = process.argv.slice(2);
if (extra.length || !host || !isAbsolute(host)
    || !({ v1: ['1.19.0'], v2: ['2.0.29', '2.3.0'] })[generation]?.includes(version)) {
  throw new Error('Usage: node scripts/check-opencode-compatibility.js <v1|v2> <reviewed-version> <absolute-native-host>');
}
// CI compatibility is deliberately credential-free, even in a configured local shell.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith('NMNM_OPENCODE_') && !key.startsWith('AWS_')
  && !key.startsWith('OPENCODE_') && key !== 'NMNM_ADAPTER_ROOT'));
const actual = execFileSync(host, ['--version'], { env, encoding: 'utf8', timeout: 15000 }).trim();
if (actual !== version && actual !== `opencode v${version}`) throw new Error(`Expected OpenCode ${version}, received ${actual}`);
env[generation === 'v1' ? 'NMNM_OPENCODE_V1' : 'NMNM_OPENCODE_V2'] = host;
const prepared = generation === 'v1' ? mkdtempSync(join(tmpdir(), 'nmnm-opencode-v1-deps-')) : null;
try {
if (prepared) {
  // V1 bootstraps this package in every fresh config directory before loading plugins.
  // Prepare it explicitly so host startup does not depend on its background installer.
  execFileSync('npm', ['install', '--prefix', prepared, '--no-audit', '--no-fund', '--ignore-scripts', '--save-exact', `@opencode-ai/plugin@${version}`],
    { cwd: root, env: { ...env, npm_config_cache: join(prepared, 'cache') }, stdio: 'inherit', timeout: 120000, killSignal: 'SIGKILL' });
  env.NMNM_OPENCODE_V1_DEPS = prepared;
}
const native = join(root, 'adapters/opencode/test', generation === 'v1' ? 'browser-rpc-v1-host.test.js' : 'browser-rpc-host.test.js');
const output = execFileSync(process.execPath, ['--test', '--test-reporter=tap', native],
  { cwd: root, env, encoding: 'utf8', timeout: 90000 });
process.stdout.write(output);
if (!new RegExp(`^# Subtest: native V${generation.slice(1)} host `, 'm').test(output)
    || !/^# tests 1$/m.test(output) || !/^# pass 1$/m.test(output) || !/^# skipped 0$/m.test(output)) {
  throw new Error('Required native OpenCode coverage was skipped or empty');
}
const tests = readdirSync(join(root, 'adapters/opencode/test'))
  .filter(name => name.endsWith('.test.js') && !/^browser-rpc-(?:v1-)?host\.test\.js$/.test(name))
  .map(name => join(root, 'adapters/opencode/test', name));
execFileSync(process.execPath, ['--test', ...tests], { cwd: root, env, stdio: 'inherit', timeout: 120000 });
execFileSync('python', [join(root, 'adapters/opencode/test/terminal_browser.py'), '--host', host, '--generation', generation,
  ...(generation === 'v2' ? ['--connected'] : [])], { cwd: root, env, stdio: 'inherit', timeout: 180000 });
console.log(`OpenCode ${generation} ${version}: native, adapter, and rendered terminal checks passed`);
} finally {
  if (prepared) rmSync(prepared, { recursive: true, force: true });
}
