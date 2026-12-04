import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NODE_LANES, satisfiesNodeLane } from './check-node-compatibility.js';

const script = fileURLToPath(new URL('./check-node-compatibility.js', import.meta.url));

test('Node compatibility lanes cover the engine floor through the latest stable major', () => {
  assert.deepEqual(NODE_LANES, ['22.19.0', '24', '25', '26']);
  assert.equal(satisfiesNodeLane('22.19.0', '22.19.0'), true);
  assert.equal(satisfiesNodeLane('22.19.0', '22.19.1'), false);
  assert.equal(satisfiesNodeLane('23', '23.11.1'), true);
  assert.equal(satisfiesNodeLane('23', '24.0.0'), false);
  assert.equal(satisfiesNodeLane('26', '26.14.0'), true);
});

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'nmnm-node-compatibility-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'scripts/check-node-compatibility.js'), readFileSync(script));
  // Stub npm only. The Node version assertion and the success path execute in the real runner.
  writeFileSync(join(root, 'bin/npm'), `#!/usr/bin/env node
if (process.argv[2] === 'test') {
  require('node:fs').writeFileSync(${JSON.stringify(join(root, 'npm-test.json'))}, JSON.stringify({ node: process.version, args: process.argv.slice(2) }));
  console.log('repository tests ok');
} else process.exit(1);
`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}` };
  // This subprocess must start its own test runner, not inherit Node's child-test mode.
  delete env.NODE_TEST_CONTEXT;
  return { root, env, run: selector => spawnSync(process.execPath, [join(root, 'scripts/check-node-compatibility.js'), selector], { encoding: 'utf8', env }) };
}

test('Node compatibility runner rejects obsolete, below-floor, or unreviewed selectors before running tests', t => {
  const host = fixture(t);
  for (const args of [[], ['latest'], ['20.19.0'], ['21'], ['23'], ['27'], ['22.19.0', 'extra']]) {
    const result = spawnSync(process.execPath, [join(host.root, 'scripts/check-node-compatibility.js'), ...args], { encoding: 'utf8', env: host.env });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Usage: node scripts\/check-node-compatibility\.js/);
  }
});

test('Node compatibility runner gates the repository test run on the selected lane', t => {
  const host = fixture(t);
  const running = process.versions.node;
  for (const lane of NODE_LANES) {
    const result = host.run(lane);
    if (satisfiesNodeLane(lane, running)) {
      assert.equal(result.status, 0, `${lane}: ${result.stderr}`);
      const marker = JSON.parse(readFileSync(join(host.root, 'npm-test.json'), 'utf8'));
      assert.deepEqual(marker.args, ['test']);
      assert.equal(marker.node, `v${running}`);
      assert.match(result.stdout, new RegExp(`Node ${running.replace(/\./g, '\\.')} compatibility: repository tests passed`));
    } else {
      assert.equal(result.status, 1, `${lane}: ${result.stdout}`);
      assert.match(result.stderr, new RegExp(`Expected Node ${lane.replace(/\./g, '\\.')}, received ${running.replace(/\./g, '\\.')}`));
    }
  }
});
