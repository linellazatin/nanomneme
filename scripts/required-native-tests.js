import { spawnSync } from 'node:child_process';
import { X_OK } from 'node:constants';
import { accessSync } from 'node:fs';
import { isAbsolute } from 'node:path';

export function requireNativeHost(key) {
  const path = process.env[key];
  if (!path || !isAbsolute(path)) throw new Error(`${key} must point to an absolute native executable`);
  accessSync(path, X_OK);
  return path;
}

export function runRequiredNativeTests(files, { cwd, env, expected, timeout = 210000 }) {
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd, env, timeout, encoding: 'utf8' });
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  const lines = (result.stdout ?? '').split(/\r?\n/);
  const passed = lines.filter(line => /^ok \d+ - /.test(line)).map(line => line.replace(/^ok \d+ - /, ''));
  if (result.status !== 0 || !lines.includes('# skipped 0') || !lines.includes('# todo 0')
    || passed.length !== expected.length || expected.some(name => !passed.includes(name))) {
    throw new Error(`Required native tests did not all pass: ${expected.join(', ')}`, { cause: result.error });
  }
}
