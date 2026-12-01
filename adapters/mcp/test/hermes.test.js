import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { packMcp } from '../scripts/pack.js';

const host = process.env.NMNM_MCP_HERMES;

test('Hermes discovers the extracted standalone MCP archive from config.yaml', {
  skip: !host && 'Set NMNM_MCP_HERMES to the Hermes CLI executable',
  timeout: 45000,
}, t => {
  const root = mkdtempSync(join(tmpdir(), 'nmnm-mcp-hermes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home');
  const agent = join(home, '.hermes');
  const project = join(root, 'project with spaces');
  const install = join(root, 'archive with spaces');
  for (const path of [agent, project, install]) mkdirSync(path, { recursive: true });
  execFileSync('tar', ['-xzf', process.env.NMNM_MCP_ARCHIVE || packMcp(root), '-C', install, '--strip-components=1']);
  const userConfig = join(home, 'MCP user settings.jsonc');
  writeFileSync(userConfig, '{"logging":{"enabled":true},"injection_budget":128}');
  writeFileSync(join(agent, 'config.yaml'), [
    'mcp_servers:',
    '  nanomneme_mcp:',
    '    command: ' + JSON.stringify(process.execPath),
    '    args: ' + JSON.stringify([join(install, 'mcp/launch.js'), '--source', 'hermes', '--config', userConfig]),
    '    cwd: ' + JSON.stringify(project),
    '',
  ].join('\n'));
  const output = execFileSync(host, ['mcp', 'test', 'nanomneme_mcp'], {
    cwd: root, env: { HOME: home, HERMES_HOME: agent, PATH: process.env.PATH, TERM: 'dumb', NO_COLOR: '1' },
    timeout: 30000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.match(output, /Tools discovered:\s+5/i);
  for (const tool of ['memory_context', 'retain_memory', 'recall_memory', 'retrieve_memory', 'remove_memory']) {
    assert.match(output, new RegExp(tool));
  }
  assert.equal(existsSync(join(project, '.nanomneme')), false);
  assert.equal(existsSync(join(home, '.local/share/nanomneme/logs')), false);
});
