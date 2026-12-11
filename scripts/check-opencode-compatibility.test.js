import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-opencode-compatibility.js', import.meta.url));

test('OpenCode compatibility rejects pre-floor, unreviewed, and mismatched native hosts', () => {
  for (const args of [[], ['1.19.0', process.execPath], ['latest', process.execPath],
    ['2.6.0', process.execPath], ['2.5.2-beta.1', process.execPath], ['~2.5.0', process.execPath],
    ['2.0.0', 'relative'], ['2.3.0', process.execPath, 'extra']]) {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Usage:/);
  }
  for (const version of ['2.0.0', '2.1.4', '2.5.12']) {
    const result = spawnSync(process.execPath, [script, version, process.execPath], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(`Expected OpenCode ${version}`));
  }
});

test('OpenCode floor gate requires RPC, native briefs, native capture and connected terminal checks', () => {
  const root = mkdtempSync(join(tmpdir(), 'nmnm-opencode-gate-'));
  try {
    for (const directory of ['scripts', 'bin', 'adapters/opencode/test']) mkdirSync(join(root, directory), { recursive: true });
    const runner = join(root, 'scripts/check-opencode-compatibility.js');
    writeFileSync(runner, readFileSync(script));
    const host = join(root, 'bin/opencode');
    writeFileSync(host, '#!/bin/sh\nprintf "opencode v2.0.0\\n"\n', { mode: 0o755 });
    // Stub only host discovery and terminal rendering; real Node TAP gates run.
    writeFileSync(join(root, 'bin/python3'), '#!/bin/sh\ntest "$4" = --connected\n', { mode: 0o755 });
    const path = name => join(root, 'adapters/opencode/test', name);
    const suites = [
      ['browser-rpc-host.test.js', 'native V2 host fixture'],
      ['native-brief.test.js', 'native OpenCode V2 delivers fixture'],
      ['native-compaction.test.js', 'native OpenCode V2 captures fixture'],
    ];
    const pass = name => `import test from 'node:test'; import assert from 'node:assert/strict';
      test(${JSON.stringify(name)}, () => {
        assert.equal(process.env.NMNM_OPENCODE_V2, ${JSON.stringify(host)});
        for (const key of ['NMNM_OPENCODE_LIVE_MODEL', 'NMNM_ADAPTER_ROOT', 'AWS_PROFILE']) assert.equal(process.env[key], undefined);
      });`;
    for (const [file, name] of suites) writeFileSync(path(file), pass(name));
    writeFileSync(path('local.test.js'), "import test from 'node:test'; test('adapter fixture', () => {});");
    const env = { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}`,
      NMNM_OPENCODE_LIVE_MODEL: 'must-not-reach-tests', NMNM_ADAPTER_ROOT: '/untrusted', AWS_PROFILE: 'must-not-reach-tests' };
    delete env.NODE_TEST_CONTEXT;
    const run = () => spawnSync(process.execPath, [runner, '2.0.0', host], { env, encoding: 'utf8' });
    const passed = run();
    assert.equal(passed.status, 0, passed.stderr);
    for (const [file, name] of suites) {
      writeFileSync(path(file), `import test from 'node:test'; test(${JSON.stringify(name)}, { skip: true }, () => {});`);
      const skipped = run();
      assert.equal(skipped.status, 1);
      assert.match(skipped.stderr, /Required native OpenCode coverage was skipped or empty/);
      writeFileSync(path(file), pass(name));
    }
    const rpc = path(suites[0][0]);
    for (const source of ['', "import test from 'node:test'; test('native fixture', () => { throw new Error('synthetic failure'); });", null]) {
      if (source === null) rmSync(rpc);
      else writeFileSync(rpc, source);
      assert.equal(run().status, 1);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
