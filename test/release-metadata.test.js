import test from 'node:test';
import assert from 'node:assert/strict';
import semver from 'semver';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function json(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

test('release metadata aligns the standalone adapter and existing components', () => {
  const root = json(new URL('../package.json', import.meta.url));
  const lock = json(new URL('../package-lock.json', import.meta.url));
  const pi = json(new URL('../adapters/pi/package.json', import.meta.url));
  const core = json(new URL('../packages/nmnm-core/package.json', import.meta.url));
  const cli = json(new URL('../packages/nmnm-cli/package.json', import.meta.url));
  const ui = json(new URL('../packages/nmnm-ui/package.json', import.meta.url));
  const claude = json(new URL('../adapters/claude/package.json', import.meta.url));
  const codex = json(new URL('../adapters/codex/package.json', import.meta.url));
  const opencode = json(new URL('../adapters/opencode/package.json', import.meta.url));
  const mcp = json(new URL('../adapters/mcp/package.json', import.meta.url));
  assert.equal(root.version, '0.12.3');
  assert.equal(mcp.name, '@openlines/nmnm-mcp');
  assert.equal(mcp.version, '0.1.2');
  assert.equal(mcp.private, true);
  assert.equal(lock.packages['node_modules/@openlines/nmnm-mcp'].resolved, 'adapters/mcp');
  assert.deepEqual(lock.packages['adapters/mcp'].devDependencies, mcp.devDependencies);
  assert.deepEqual(lock.packages['adapters/mcp'].bundleDependencies, mcp.bundleDependencies);
  assert.deepEqual([...mcp.bundleDependencies].sort(), Object.keys(mcp.dependencies).sort());
  assert.equal(lock.version, root.version);
  assert.equal(lock.packages['adapters/codex'].name, '@openlines/nmnm-codex');
  assert.equal(lock.packages['node_modules/@openlines/nmnm-codex'].resolved, 'adapters/codex');
  assert.equal(core.version, '0.4.2');
  assert.equal(core.exports['./logging'], './src/logslines.js');
  assert(core.files.includes('src/logslines.js'));
  assert(!core.files.includes('src/logging.js'));
  assert.equal(cli.version, '0.5.2');
  assert.equal(ui.name, '@openlines/nmnm-ui');
  assert.equal(ui.version, '0.1.6');
  assert.notEqual(ui.private, true);
  assert(semver.satisfies(ui.version, cli.dependencies['@openlines/nmnm-ui']));
  assert(semver.subset(cli.dependencies['@openlines/nmnm-ui'], '^0.1.6'));
  assert.equal(cli.engines.node, ui.engines.node);
  assert.equal(ui.exports, './src/launcher.js');
  assert.equal(ui.engines.node, root.engines.node);
  assert.equal(lock.packages['node_modules/@openlines/nmnm-ui'].resolved, 'packages/nmnm-ui');
  assert.equal(pi.version, '0.5.3');
  assert.equal(claude.name, '@openlines/nmnm-claude');
  assert.equal(claude.version, '0.3.4');
  const claudeLock = json(new URL('../adapters/claude/package-lock.json', import.meta.url));
  assert.equal(claudeLock.version, claude.version);
  assert.equal(claudeLock.packages[''].version, claude.version);
  assert.equal(claude.dependencies['@modelcontextprotocol/sdk'], '^1.32.3');
  assert.equal(lock.packages['adapters/claude'].dependencies['@modelcontextprotocol/sdk'], claude.dependencies['@modelcontextprotocol/sdk']);
  const [sdkMajor, sdkMinor] = lock.packages['node_modules/@modelcontextprotocol/sdk'].version.split('.').map(Number);
  assert.ok(sdkMajor > 1 || (sdkMajor === 1 && sdkMinor >= 32), 'MCP SDK must include the current advisory fixes');
  assert.equal(codex.version, '0.4.2');
  assert.equal(opencode.version, '0.4.2');
  for (const [path, pkg] of [['', root], ['packages/nmnm-core', core], ['packages/nmnm-cli', cli], ['packages/nmnm-ui', ui],
    ['adapters/pi', pi], ['adapters/claude', claude], ['adapters/codex', codex], ['adapters/opencode', opencode], ['adapters/mcp', mcp]]) {
    assert.equal(lock.packages[path].version, pkg.version, `${path || 'root'} lockfile version`);
    assert.deepEqual(lock.packages[path].engines, pkg.engines, `${path || 'root'} lockfile engines`);
    assert.deepEqual(lock.packages[path].dependencies, pkg.dependencies, `${path || 'root'} lockfile dependencies`);
  }
  for (const pkg of [cli, ui, pi, codex, opencode, mcp]) {
    const range = pkg.dependencies['@openlines/nmnm-core'];
    assert(range.startsWith('^'), `${pkg.name} must allow compatible core patches`);
    assert(semver.satisfies(core.version, range), `${pkg.name} must accept checkout core`);
    assert(semver.subset(range, '^0.4.2'), `${pkg.name} must require patched core creation and exclude the next minor`);
  }
  for (const path of ['packages/nmnm-cli', 'packages/nmnm-ui', 'adapters/pi', 'adapters/codex', 'adapters/opencode']) {
    assert.equal(lock.packages[path].dependencies['@openlines/nmnm-core'], json(new URL(`../${path}/package.json`, import.meta.url)).dependencies['@openlines/nmnm-core'], `${path} lockfile core range`);
  }
  assert.equal(claude.dependencies['@openlines/nmnm-core'], undefined);
  assert.equal(lock.packages['adapters/claude'].dependencies['@openlines/nmnm-core'], undefined);
  assert.equal(json(new URL('../adapters/claude/.claude-plugin/plugin.json', import.meta.url)).version, claude.version);
  assert.equal(root.engines.node, '>=22.19.0 <23 || >=24');
  assert.equal(pi.engines.node, root.engines.node);
  assert.equal(root.devDependencies['@earendil-works/pi-coding-agent'], '>=1.0.0');
  // Development host policy is ~1.8.0; npm ci still uses an exact lockfile resolution.
  assert.match(lock.packages['node_modules/@earendil-works/pi-coding-agent'].version,
    /^1\.8\.(0|[1-9]\d*)(?:\+[0-9A-Za-z.-]+)?$/, 'Pi test host must satisfy ~1.8.0');
  assert.deepEqual(pi.peerDependencies, {
    '@earendil-works/pi-coding-agent': '>=1.0.0',
    '@earendil-works/pi-tui': '>=1.0.0',
    typebox: '*',
  });
  assert.deepEqual(pi.peerDependenciesMeta, { '@earendil-works/pi-coding-agent': { optional: true } });
  assert.deepEqual(lock.packages['adapters/pi'].peerDependencies, pi.peerDependencies);
  assert.deepEqual(lock.packages['adapters/pi'].peerDependenciesMeta, pi.peerDependenciesMeta);
  assert.equal(root.devDependencies['@openlines/logslines'], undefined);
  assert.equal(lock.packages['../logslines'], undefined);
  assert.equal(root.devDependencies.esbuild, '0.28.2');
  assert.equal(pi.dependencies['@openlines/logslines'], undefined);
  assert.equal(pi.dependencies['@openlines/nmnm-logger'], undefined);
  assert.equal(lock.packages['packages/logger'], undefined);
});

test('all component engines exclude Node 23 while preserving their existing floors', () => {
  for (const path of ['', 'packages/nmnm-core', 'packages/nmnm-cli', 'packages/nmnm-ui', 'adapters/pi', 'adapters/claude', 'adapters/codex', 'adapters/opencode', 'adapters/mcp']) {
    const pkg = json(new URL(`../${path ? `${path}/` : ''}package.json`, import.meta.url));
    const floor = ['packages/nmnm-core', 'adapters/claude', 'adapters/opencode'].includes(path) ? '22.13.0' : '22.19.0';
    assert.equal(pkg.engines.node, `>=${floor} <23 || >=24`, `${path || 'root'} engine range`);
    for (const version of [floor, '22.23.2', '24.0.0', '25.0.0', '26.0.0']) assert.ok(semver.satisfies(version, pkg.engines.node), `${pkg.name} accepts ${version}`);
    for (const version of ['22.12.0', '23.0.0', '23.11.1']) assert.ok(!semver.satisfies(version, pkg.engines.node), `${pkg.name} rejects ${version}`);
  }
  const claude = json(new URL('../adapters/claude/package.json', import.meta.url));
  const lock = json(new URL('../adapters/claude/package-lock.json', import.meta.url));
  assert.deepEqual(lock.packages[''].engines, claude.engines);
});

test('Codex direct adapter remains private and is not released to npm', () => {
  const codex = json(new URL('../adapters/codex/package.json', import.meta.url));
  const ci = readFileSync(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8');
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

  assert.equal(codex.private, true);
  assert.equal(codex.publishConfig, undefined);
  assert.match(ci, /npm run validate/);
  assert.doesNotMatch(release, /@openlines\/nmnm-codex/);
  assert.doesNotMatch(readme, /npmjs\.com\/package\/%40openlines%2Fnmnm-codex/);
});

test('OpenCode V2 consumes the host-provided API without the legacy V1 dependency', () => {
  const root = json(new URL('../package.json', import.meta.url));
  const opencode = json(new URL('../adapters/opencode/package.json', import.meta.url));
  const lock = json(new URL('../package-lock.json', import.meta.url));
  assert.equal(opencode.dependencies['@opencode-ai/plugin'], undefined);
  assert.equal(root.overrides['@opencode-ai/plugin'], undefined);
  assert.equal(lock.packages['node_modules/@opencode-ai/plugin'], undefined);
  assert.deepEqual(Object.keys(opencode.exports), ['.', './server', './tui']);
});

test('validation is shared by branch CI and release without publishing permissions', () => {
  assert.deepEqual(readdirSync(new URL('../.github/workflows/', import.meta.url)).sort(), ['release.yml', 'validate.yml']);
  const validation = readFileSync(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8');
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert.match(validation, /pull_request:/);
  assert.match(validation, /branches:\n      - main/);
  assert.match(validation, /workflow_call:/);
  assert.match(validation, /release:\n\s+type: boolean\n\s+default: false/);
  assert.match(validation, /value: \$\{\{ jobs\.validate\.outputs\.notes \}\}/);
  assert.equal((validation.match(/if: inputs.release/g) ?? []).length, 2);
  assert.doesNotMatch(validation, /contents: write|id-token: write|secrets: inherit/);
  assert.match(validation, /group: validate-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}/);
  assert.match(release, /validate:\n    uses: \.\/\.github\/workflows\/validate\.yml\n    with:\n      release: true/);
  assert.doesNotMatch(release, /pi-compatibility:|opencode-compatibility:|\n  ui:/);
});

test('tag publishing requires the same blocking rendered UI job as branch CI', () => {
  const ci = readFileSync(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8');
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  const releaseUi = ci.split('\n  ui:')[1].trim();
  assert.match(release, /uses: \.\/\.github\/workflows\/validate\.yml/);
  const publish = release.split('\n  publish:')[1];
  assert.match(publish, /needs: validate/);
  assert.doesNotMatch(publish, /if:.*always\(\)/);
  assert.doesNotMatch(releaseUi, /continue-on-error/);
  assert.match(releaseUi, /image: mcr\.microsoft\.com\/playwright\/python:v1\.62\.0-noble/);
  assert.match(releaseUi, /options: --init --ipc=host/);
  assert.match(releaseUi, /PLAYWRIGHT_BROWSERS_PATH: \/ms-playwright/);
  assert.match(releaseUi, /python -m pip install playwright==1\.62\.0/);
  assert.match(releaseUi, /python -m playwright install --only-shell chromium/);
  assert.doesNotMatch(releaseUi, /--with-deps|apt-get|matrix:/);
  assert.match(releaseUi, /name: Run all browser workflow and accessibility checks\n        timeout-minutes: 6\n        env:\n          HOME: \/root\n        run: bash scripts\/run-ui-browser-checks\.sh/);
  assert.match(releaseUi, /timeout-minutes: 15/);
  assert.match(releaseUi, /retention-days: 7/);
});

test('CI and release use read-only validation while retaining informational audit and publish order', () => {
  const validation = readFileSync(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8');
  assert.equal((validation.match(/run: npm run validate/g) ?? []).length, 1);
  assert.match(validation, /run: npm audit --audit-level=high\n\s+continue-on-error: true/);
  assert.doesNotMatch(validation, /run: npm test|run: node scripts\/check-logging-packages|logslines:build|logslines:update|codex:update|--prepare-codex/);
  assert.match(validation, /run: git diff --check/);
  assert.match(validation, /npm pack --dry-run/);
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  const publish = ['core', 'UI', 'CLI', 'Pi adapter', 'OpenCode adapter'].map(name => release.indexOf(`name: Publish ${name} when this version is new`));
  assert.ok(publish.every((position, index) => position >= 0 && (!index || position > publish[index - 1])));
  assert.match(release, /release: true/);
});

test('shared validation gates CI and release on Pi compatibility alongside locked validation', () => {
  const ci = readFileSync(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8');
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert.match(ci, /pi-compatibility:/);
  assert.match(ci, /fail-fast: false/);
  const selectors = ci.match(/^        host: \[(.+)\]$/m)?.[1].match(/'[^']+'/g);
  assert.deepEqual(selectors, ["'1.0.0'", ...Array.from({ length: 13 }, (_, minor) => `'~1.${minor}.0'`)]);
  for (const host of ['0.87.0', '~0.87.0', '~0.99.0']) assert.ok(!ci.includes(`'${host}'`));
  assert.match(ci, /node scripts\/check-pi-compatibility\.js/);
  assert.match(ci, /NMNM_PI_REQUIRE_THREADING_TESTS: \$\{\{ \(matrix\.host == '~1\.5\.0' \|\| matrix\.host == '~1\.6\.0' \|\| matrix\.host == '~1\.7\.0' \|\| matrix\.host == '~1\.8\.0' \|\| matrix\.host == '~1\.9\.0' \|\| matrix\.host == '~1\.10\.0' \|\| matrix\.host == '~1\.11\.0' \|\| matrix\.host == '~1\.12\.0'\) && '1' \|\| '0' \}\}/);
  assert.match(ci, /NMNM_PI_REQUIRE_NATIVE_TESTS: \$\{\{ \(matrix\.host == '1\.0\.0' \|\| matrix\.host == '~1\.8\.0' \|\| matrix\.host == '~1\.9\.0' \|\| matrix\.host == '~1\.10\.0' \|\| matrix\.host == '~1\.11\.0' \|\| matrix\.host == '~1\.12\.0'\) && '1' \|\| '0' \}\}/);
  const compatibility = readFileSync(new URL('../scripts/check-pi-compatibility.js', import.meta.url), 'utf8');
  assert.match(compatibility, /NMNM_PI_REQUIRE_THREADING_TESTS/);
  assert.match(compatibility, /host-threading\.test\.js/);
  assert.match(compatibility, /NMNM_PI_REQUIRE_NATIVE_TESTS/);
  assert.match(compatibility, /native-compaction\.test\.js/);
  assert.match(compatibility, /# skipped 0/);
  assert.doesNotMatch(release, /check-pi-compatibility|pi-compatibility:/);
});

test('shared validation blocks release on isolated native adapter and MCP delivery', () => {
  const ci = readFileSync(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8');
  const native = ci.split('\n  native-delivery:')[1].split('\n  hermes-delivery:')[0];
  const hermes = ci.split('\n  hermes-delivery:')[1].split('\n  validate:')[0];
  assert.doesNotMatch(native + hermes, /continue-on-error|secrets:/);
  for (const key of ['CLAUDE_FLOOR', 'CLAUDE_NATIVE', 'CODEX_NATIVE', 'PI_NATIVE', 'OPENCODE_V2', 'MCP_TERMINAL_PYTHON']) {
    assert.ok(native.includes(`export NMNM_${key}=`), key);
  }
  assert.match(native, /node scripts\/check-native-delivery\.js adapters/);
  assert.match(hermes, /HERMES_REVISION: [0-9a-f]{40}\b/);
  assert.match(hermes, /uv sync --locked --no-dev --extra mcp/);
  assert.match(hermes, /node scripts\/check-native-delivery\.js hermes/);
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert.match(release, /uses: \.\/\.github\/workflows\/validate\.yml/);
  assert.match(release, /publish:\n    needs: validate/);
});

test('shared validation gates CI and release on Node compatibility through the latest stable major', () => {
  const ci = readFileSync(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8');
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert.match(ci, /node-compatibility:/);
  assert.match(ci, /fail-fast: false/);
  const workflow = ci.split('\n  node-compatibility:')[1].split('\n  ui:')[0];
  assert.doesNotMatch(workflow, /continue-on-error/);
  for (const version of ['22.19.0', '24', '25', '26']) assert.ok(workflow.includes(`'${version}'`));
  for (const version of ['20.19.0', '21', '23', '27']) assert.ok(!workflow.includes(`'${version}'`));
  assert.match(ci, /node scripts\/check-node-compatibility\.js/);
  const runner = readFileSync(new URL('../scripts/check-node-compatibility.js', import.meta.url), 'utf8');
  assert.match(runner, /process\.versions\.node/);
  assert.match(runner, /\['test'\]/);
  assert.doesNotMatch(release, /check-node-compatibility|node-compatibility:/);
});

test('CI and release require credential-free native and rendered OpenCode compatibility', () => {
  const validation = readFileSync(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8');
  const workflow = validation.match(/\n  opencode-compatibility:\n([\s\S]*?)(?=\n  validate:)/)?.[1];
  assert.ok(workflow);
  assert.match(workflow, /fail-fast: false/);
  const selectors = workflow.match(/^        selector: \[(.+)\]$/m)?.[1].match(/'[^']+'/g);
  assert.deepEqual(selectors, ["'2.0.0'", ...Array.from({ length: 6 }, (_, minor) => `'~2.${minor}.0'`)]);
  assert.doesNotMatch(workflow, /1\.19\.0|opencode-ai|generation:/);
  assert.match(workflow, /HOST_VERSION: \$\{\{ steps\.opencode-host\.outputs\.version \}\}/);
  assert.match(workflow, /node-version: 22/);
  assert.match(workflow, /pexpect==4\.9\.0 pyte==0\.8\.2/);
  assert.match(workflow, /node scripts\/check-opencode-compatibility\.js/);
  assert.doesNotMatch(workflow, /continue-on-error|secrets:|AWS_|LIVE_MODEL/);
  const runner = readFileSync(new URL('../scripts/check-opencode-compatibility.js', import.meta.url), 'utf8');
  assert.match(runner, /# skipped 0/);
  assert.match(runner, /terminal_browser\.py/);
  assert.match(runner, /--connected/);
});

test('OpenCode CI resolves the newest stable patch once and installs the exact result', () => {
  const validation = readFileSync(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8');
  const install = validation.match(/id: opencode-host\n[\s\S]*?\n        run: \|\n([\s\S]*?)(?=      - name:)/)?.[1]
    .split('\n').map(line => line.replace(/^          /, '')).join('\n');
  assert.ok(install);
  const directory = mkdtempSync(join(tmpdir(), 'nmnm-opencode-version-'));
  const output = join(directory, 'output');
  const stub = `npm() {
    if test "$1" = view; then
      test "$*" = "view @opencode/cli@$HOST_SELECTOR version --json" || return 1
      printf '%s\\n' "$VERSIONS"
    else
      printf '%s\\n' "$*"
    fi
  }\n`;
  try {
    for (const [selector, versions, expected] of [
      ['2.0.0', '2.0.0', '2.0.0'],
      ['~2.5.0', ['2.5.10', '2.6.0', '2.5.1', '2.5.11-beta.1'], '2.5.10'],
      ['~2.5.0', ['2.6.0', '2.5.1-beta.1'], null],
    ]) {
      const env = { ...process.env, HOST_SELECTOR: selector, VERSIONS: JSON.stringify(versions), GITHUB_OUTPUT: output, RUNNER_TEMP: directory };
      const result = spawnSync('bash', ['-e', '-c', stub + install], { env, encoding: 'utf8' });
      if (!expected) {
        assert.notEqual(result.status, 0);
        assert.equal(result.stdout, '');
        continue;
      }
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), `install --prefix ${directory}/opencode-host --no-audit --no-fund --no-package-lock @opencode/cli@${expected}`);
      assert.equal(readFileSync(output, 'utf8'), `version=${expected}\n`);
      rmSync(output);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('release mode accepts only a matching root version tag', () => {
  const validation = readFileSync(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8');
  const script = validation.match(/name: Verify release tag\n        if: inputs.release\n        run: \|\n([\s\S]*?)(?=      - name:)/)[1]
    .split('\n').map(line => line.replace(/^          /, '')).join('\n');
  const directory = mkdtempSync(join(tmpdir(), 'nmnm-release-tag-'));
  try {
    writeFileSync(join(directory, 'package.json'), '{"version":"0.9.2"}');
    for (const [type, name, expected] of [['tag', 'v0.9.2', 0], ['tag', 'v0.9.1', 1], ['branch', 'v0.9.2', 1]]) {
      const result = spawnSync('bash', ['-e', '-c', script], {
        cwd: directory, env: { ...process.env, GITHUB_REF_TYPE: type, GITHUB_REF_NAME: name }, encoding: 'utf8',
      });
      assert.equal(result.status, expected, result.stderr);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('release validates changelog before publishing and forwards the extracted notes', () => {
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  const validation = readFileSync(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8');
  const publish = release.split('\n  publish:')[1];
  assert.match(validation, /notes: \$\{\{ steps\.changelog\.outputs\.notes \}\}/);
  assert.match(publish, /needs: validate/);
  assert.match(publish, /body: \$\{\{ needs\.validate\.outputs\.notes \}\}/);
  assert.doesNotMatch(publish, /Extract changelog/);
  const script = validation.match(/id: changelog\n        run: \|\n([\s\S]*?)(?=      #)/)[1]
    .split('\n').map(line => line.replace(/^          /, '')).join('\n');
  const directory = mkdtempSync(join(tmpdir(), 'nmnm-release-notes-'));
  const output = join(directory, 'output');
  try {
    const env = { ...process.env, GITHUB_REF_NAME: 'v0.8.0', GITHUB_OUTPUT: output };
    writeFileSync(join(directory, 'CHANGELOG.md'), '# Changelog\n\n## 0.8.0 - Workbench\n\n### New\n\n- UI workbench.\n\n## 0.7.0\n\n- Older change.\n');
    const extracted = spawnSync('bash', ['-e', '-c', script], { cwd: directory, env, encoding: 'utf8' });
    assert.equal(extracted.status, 0, extracted.stderr);
    const notes = readFileSync(output, 'utf8');
    assert.match(notes, /### New\n\n- UI workbench\./);
    assert.doesNotMatch(notes, /Older change/);
    rmSync(output);
    for (const changelog of ['## 0.7.0\n\n- Older change.\n', '## 0.8.0\n\n## 0.7.0\n- Older change.\n']) {
      writeFileSync(join(directory, 'CHANGELOG.md'), changelog);
      const rejected = spawnSync('bash', ['-e', '-c', script], { cwd: directory, env, encoding: 'utf8' });
      assert.notEqual(rejected.status, 0);
      assert.throws(() => readFileSync(output));
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
