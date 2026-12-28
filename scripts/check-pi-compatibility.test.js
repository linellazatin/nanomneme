import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-pi-compatibility.js', import.meta.url));

function fixture(t, version = '1.8.0') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'nmnm-pi-compatibility-gate-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'bin'));
  mkdirSync(join(root, 'adapters/pi/test'), { recursive: true });
  writeFileSync(join(root, 'scripts/check-pi-compatibility.js'), readFileSync(script));
  // Stub registry/install commands only. The real runner and Node TAP checks execute.
  writeFileSync(join(root, 'bin/npm'), `#!/usr/bin/env node
if (process.argv[2] === 'view') console.log(JSON.stringify(process.argv[4] === 'version' ? '${version}'
  : process.argv[3].startsWith('@earendil-works/pi-coding-agent@') ? { typebox: '1.3.27', '@earendil-works/pi-agent-core': '^${version}', '@earendil-works/pi-ai': '^${version}', '@earendil-works/pi-codemode': '^${version}', '@earendil-works/pi-tui': '^${version}' }
  : process.argv[3].startsWith('@earendil-works/pi-ai@') ? { '@earendil-works/pi-telemetry': '^${version}' } : {}));
else if (process.argv[2] === 'install') {
  const fs = require('node:fs');
  fs.writeFileSync(${JSON.stringify(join(root, 'install.json'))}, JSON.stringify(process.argv.slice(3)));
  if (process.env.FAIL_INSTALL) process.exit(1);
}
else process.exit(1);
`, { mode: 0o755 });
  for (const name of ['@earendil-works/pi-coding-agent', '@earendil-works/pi-tui', '@earendil-works/pi-ai', '@earendil-works/pi-agent-core', '@earendil-works/pi-codemode', '@earendil-works/pi-telemetry', 'typebox']) {
    const directory = join(root, 'node_modules', name);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ version: name === 'typebox' ? '1.3.27' : version, bin: { pi: 'dist/bundle/cli.js' } }));
  }
  const env = { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}`, NMNM_PI_REQUIRE_THREADING_TESTS: '0', NMNM_PI_REQUIRE_NATIVE_TESTS: '0' };
  // This subprocess must start its own test runner, not inherit Node's child-test mode.
  delete env.NODE_TEST_CONTEXT;
  writeFileSync(join(root, 'adapters/pi/test/smoke.test.js'), "import test from 'node:test'; test('adapter probe', () => {});");
  return {
    root, env,
    run: range => spawnSync(process.execPath, [join(root, 'scripts/check-pi-compatibility.js'), range], { encoding: 'utf8', env }),
  };
}

test('Pi compatibility runner rejects obsolete or unsupported selectors before installing dependencies', t => {
  const host = fixture(t);
  for (const args of [[], ['latest'], ['0.87.0'], ['~0.87.0'], ['~0.99.0'], ['~1.13.0'], ['~1.01.0'], ['1.11.1'], ['1.12.1'], ['1.0.0', 'extra'], ['--canary', '1.12.0']]) {
    const result = spawnSync(process.execPath, [join(host.root, 'scripts/check-pi-compatibility.js'), ...args], { encoding: 'utf8', env: host.env });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Usage: node scripts\/check-pi-compatibility\.js/);
  }
});

test('Pi compatibility runner accepts reviewed exact and patch-line selectors', t => {
  for (const range of ['1.0.0', '1.11.0', '1.12.0', '~1.0.0', '~1.1.0', '~1.2.0', '~1.3.0', '~1.4.0', '~1.5.0', '~1.6.0', '~1.7.0', '~1.8.0', '~1.9.0', '~1.10.0', '~1.11.0', '~1.12.0']) {
    const host = fixture(t, range.replace('~', ''));
    const result = host.run(range);
    assert.equal(result.status, 0, `${range}: ${result.stderr}`);
  }
});

test('Pi compatibility canary mode resolves the registry latest without a reviewed selector', t => {
  const host = fixture(t, '1.13.0');
  const result = host.run('--canary');
  assert.equal(result.status, 0, result.stderr);
  const installed = JSON.parse(readFileSync(join(host.root, 'install.json'), 'utf8'));
  assert.ok(installed.includes('@earendil-works/pi-tui@1.13.0'));
  assert.ok(result.stdout.includes('Pi compatibility canary: @earendil-works/pi-coding-agent 1.13.0'), result.stdout);
});

test('Pi canary reports the exact install target even if the install fails', t => {
  const host = fixture(t, '1.13.0');
  const envFile = join(host.root, 'github-env');
  const summary = join(host.root, 'summary');
  writeFileSync(envFile, '');
  writeFileSync(summary, '');
  Object.assign(host.env, { GITHUB_ENV: envFile, GITHUB_STEP_SUMMARY: summary, FAIL_INSTALL: '1' });
  const result = host.run('--canary');
  assert.equal(result.status, 1);
  const installed = JSON.parse(readFileSync(join(host.root, 'install.json'), 'utf8'));
  assert.ok(installed.includes('@earendil-works/pi-coding-agent@1.13.0'));
  assert.equal(readFileSync(envFile, 'utf8'), 'CANARY_VERSION=1.13.0\n');
  assert.match(readFileSync(summary, 'utf8'), /Pi canary target: 1\.13\.0/);
});

test('Pi canary workflow leaves latest resolution to the compatibility runner', () => {
  const workflow = readFileSync(new URL('../.github/workflows/pi-canary.yml', import.meta.url), 'utf8');
  assert.match(workflow, /run: node scripts\/check-pi-compatibility\.js --canary/);
  assert.doesNotMatch(workflow, /npm view/);
});

test('Pi compatibility pins and reports transitive host siblings instead of mixing caret-compatible releases', t => {
  const host = fixture(t, '1.0.4');
  const result = host.run('~1.0.0');
  assert.equal(result.status, 0, result.stderr);
  const installed = JSON.parse(readFileSync(join(host.root, 'install.json'), 'utf8'));
  for (const name of ['pi-coding-agent', 'pi-tui', 'pi-ai', 'pi-agent-core', 'pi-codemode', 'pi-telemetry']) {
    assert.ok(installed.includes(`@earendil-works/${name}@1.0.4`), name);
    assert.ok(result.stdout.includes(`@earendil-works/${name} 1.0.4`), name);
  }
});

for (const [kind, filename, name] of [
  ['threading', 'host-threading.test.js', 'Pi threading probe'],
  ['native', 'native-compaction.test.js', 'native Pi compaction probe'],
]) test(`required Pi ${kind} coverage rejects skipped, empty, missing, or failing suites`, t => {
  const host = fixture(t);
  host.env[kind === 'native' ? 'NMNM_PI_REQUIRE_NATIVE_TESTS' : 'NMNM_PI_REQUIRE_THREADING_TESTS'] = '1';
  const path = join(host.root, 'adapters/pi/test', filename);
  const nativeAssertion = kind === 'native'
    ? `if (process.env.NMNM_PI_NATIVE !== ${JSON.stringify(join(host.root, 'node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js'))}) throw new Error('Wrong native host');`
    : '';
  for (const [scenario, source] of [
    ['passed', `import test from 'node:test'; test('${name}', () => { ${nativeAssertion} });`],
    ['skipped', `import test from 'node:test'; test('${name}', { skip: true }, () => {});`],
    ['empty', ''],
    ['missing', null],
    ['failed', `import test from 'node:test'; test('${name}', () => { throw new Error('synthetic failure'); });`],
  ]) {
    if (source === null) rmSync(path);
    else writeFileSync(path, source);
    const result = host.run('~1.8.0');
    assert.equal(result.status, scenario === 'passed' ? 0 : 1, `${scenario}: ${result.stderr}`);
    if (['skipped', 'empty'].includes(scenario)) assert.match(result.stderr, new RegExp(`Required Pi ${kind} coverage was skipped or empty`));
  }
});
