import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const checkout = fileURLToPath(new URL('../../..', import.meta.url));

test('standalone archive builds from reduced sources and runs without checkout or package manager', { timeout: 30000 }, async t => {
  const sandbox = mkdtempSync(join(tmpdir(), 'nmnm-mcp-artifact-'));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const build = join(sandbox, 'reduced source');
  const install = join(sandbox, 'relocated archive');
  const home = join(sandbox, 'home');
  const project = join(sandbox, 'project');
  for (const path of [build, install, home, project]) mkdirSync(path);

  const core = 'packages/nmnm-core';
  const coreFiles = JSON.parse(readFileSync(join(checkout, core, 'package.json'))).files;
  const runtimeDependencies = ['@modelcontextprotocol/server', '@modelcontextprotocol/core', 'jsonc-parser', 'zod'];
  for (const path of [
    'package-lock.json', 'adapters/mcp/README.md', 'adapters/mcp/package.json', 'adapters/mcp/LICENSE',
    'adapters/mcp/scripts/pack.js', 'adapters/mcp/mcp', 'adapters/mcp/src',
    ...['package.json', ...coreFiles].map(path => join(core, path)),
    ...runtimeDependencies.map(name => join('node_modules', name)),
  ]) {
    const destination = join(build, path);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(join(checkout, path), destination, { recursive: true });
  }
  assert.deepEqual(['claude', 'codex'].filter(name => existsSync(join(build, 'adapters', name))), []);
  const packed = execFileSync(process.execPath, [join(build, 'adapters/mcp/scripts/pack.js'), sandbox], {
    cwd: build, encoding: 'utf8',
  }).trim();
  const entries = execFileSync('tar', ['-tzf', packed], { encoding: 'utf8' }).trim().split('\n');
  for (const path of ['LICENSE', 'mcp/launch.js', ...runtimeDependencies.flatMap(name =>
    ['package.json', name === 'jsonc-parser' ? 'LICENSE.md' : 'LICENSE'].map(file => join('node_modules', name, file))),
    'node_modules/@openlines/nmnm-core/LICENSE',
    'node_modules/@openlines/nmnm-core/src/logging-runtime.generated.js']) assert(entries.includes('package/' + path), path);
  assert(entries.every(path => !/node_modules\/(?:@modelcontextprotocol\/client|@openlines\/nmnm-(?:claude|codex))\/|^package\/(?:scripts|test)\//.test(path)));
  execFileSync('tar', ['-xzf', packed, '-C', install, '--strip-components=1']);
  rmSync(build, { recursive: true });

  const data = join(home, '.local/share/nanomneme');
  const log = join(data, 'logs/nmnm-mcp.jsonl');
  const config = join(sandbox, 'artifact user.jsonc');
  writeFileSync(config, '{"logging":{"enabled":true},"injection_budget":128}');
  for (const enabled of [false, true]) {
    const client = new Client({ name: 'independent-artifact-check', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(install, 'mcp/launch.js'), '--source', 'archive-test', ...(enabled ? ['--config', config] : [])],
      cwd: project, env: { HOME: home, PATH: '/nonexistent', NODE_PATH: '' },
      stderr: 'pipe',
    });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      assert.equal(tools.length, 5);
      assert.equal(tools.find(tool => tool.name === 'retain_memory').annotations.destructiveHint, true);
      const context = await client.callTool({ name: 'memory_context', arguments: {} });
      assert.deepEqual(JSON.parse(context.content[0].text), { status: 'empty', text: '' });
      async function call(operation, args) {
        const result = await client.callTool({ name: operation + '_memory', arguments: args });
        assert.notEqual(result.isError, true, JSON.stringify(result));
        return JSON.parse(result.content[0].text);
      }
      const content = 'Offline archive memory';
      const { id } = await call('retain', { content, store: 'global' });
      assert.equal((await call('recall', { id, store: 'global' })).record.content, content);
      assert.equal((await call('retrieve', { query: 'archive', store: 'global' })).items[0].id, id);
      assert.equal((await call('remove', { id, store: 'global' })).status, 'ok');
    } finally {
      await client.close();
    }
    assert.equal(existsSync(log), enabled);
  }
  const logRows = readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(logRows.map(row => [row.service.component, row.operation, row.status]),
    ['retain', 'recall', 'retrieve', 'remove'].map(operation => ['nmnm-mcp', operation, 'ok']));
});
