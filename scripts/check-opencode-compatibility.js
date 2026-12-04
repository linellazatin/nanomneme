#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const [version, host, ...extra] = process.argv.slice(2);
if (extra.length || !host || !isAbsolute(host) || !['2.0.0', '2.0.29', '2.3.0', '2.4.4'].includes(version)) {
  throw new Error('Usage: node scripts/check-opencode-compatibility.js <reviewed-version> <absolute-native-host>');
}
// CI compatibility is deliberately credential-free, even in a configured local shell.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith('NMNM_OPENCODE_') && !key.startsWith('AWS_')
  && !key.startsWith('OPENCODE_') && key !== 'NMNM_ADAPTER_ROOT'));
const actual = execFileSync(host, ['--version'], { env, encoding: 'utf8', timeout: 15000 }).trim();
if (actual !== version && actual !== `opencode v${version}`) throw new Error(`Expected OpenCode ${version}, received ${actual}`);
env.NMNM_OPENCODE_V2 = host;
const directory = join(root, 'adapters/opencode/test');
const required = new Map([
  ['browser-rpc-host.test.js', /^# Subtest: native V2 host /m],
  ['native-brief.test.js', /^# Subtest: native OpenCode V2 delivers /m],
  ['native-compaction.test.js', /^# Subtest: native OpenCode V2 captures /m],
]);
for (const [name, subtest] of required) {
  const output = execFileSync(process.execPath, ['--test', '--test-reporter=tap', join(directory, name)],
    { cwd: root, env, encoding: 'utf8', timeout: 90000 });
  process.stdout.write(output);
  if (!subtest.test(output) || !/^# tests 1$/m.test(output) || !/^# pass 1$/m.test(output) || !/^# skipped 0$/m.test(output)) {
    throw new Error(`Required native OpenCode coverage was skipped or empty: ${name}`);
  }
}
const tests = readdirSync(directory).filter(name => name.endsWith('.test.js') && !required.has(name)).map(name => join(directory, name));
execFileSync(process.execPath, ['--test', ...tests], { cwd: root, env, stdio: 'inherit', timeout: 120000 });
execFileSync('python3', [join(directory, 'terminal_browser.py'), '--host', host, '--connected'],
  { cwd: root, env, stdio: 'inherit', timeout: 180000 });
console.log(`OpenCode ${version}: native, adapter, and rendered terminal checks passed`);
