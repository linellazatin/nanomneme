import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runRequiredNativeTests } from './required-native-tests.js';

test('native test gate requires each expected test to pass without skips or todos', t => {
  const root = mkdtempSync(join(tmpdir(), 'nmnm-required-native-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'fixture.test.mjs');
  const options = { cwd: root, env: { ...process.env }, expected: ['native fixture'] };
  delete options.env.NODE_TEST_CONTEXT;
  for (const [scenario, source] of [
    ['passed', "test('native fixture', () => {});"],
    ['unrelated', "test('unrelated fixture', () => {});"],
    ['absent', ''],
    ['skipped', "test('native fixture', { skip: true }, () => {});"],
    ['todo', "test('native fixture', { todo: true }, () => {});"],
    ['failed', "test('native fixture', () => { throw Error('fixture failed'); });"],
  ]) {
    writeFileSync(path, `import test from 'node:test';\n${source}`);
    if (scenario === 'passed') runRequiredNativeTests([path], options);
    else assert.throws(() => runRequiredNativeTests([path], options), /Required native tests/, scenario);
  }
});
