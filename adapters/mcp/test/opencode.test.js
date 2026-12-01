import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { open } from '@openlines/nmnm-core';
import { packMcp } from '../scripts/pack.js';

const exec = promisify(execFile);
const host = process.env.NMNM_MCP_OPENCODE_V2;
const alias = 'nanomneme_mcp';

test('OpenCode V2 routes a generic MCP registration to each project store', {
  skip: !host && 'Set NMNM_MCP_OPENCODE_V2 to the native executable',
  timeout: 90000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'nmnm-mcp-opencode-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home');
  const config = join(home, 'config/opencode');
  const install = join(root, 'archive with spaces');
  const names = ['alpha', 'beta'];
  const projects = names.map(name => join(root, name));
  for (const path of [config, install, ...projects]) mkdirSync(path, { recursive: true });
  const userConfig = join(home, 'mcp settings.jsonc');
  writeFileSync(userConfig, '{"autoretention":{"enabled":true,"always_ask":["OpenCode context fixture"]}}');
  execFileSync('tar', ['-xzf', process.env.NMNM_MCP_ARCHIVE || packMcp(root), '-C', install, '--strip-components=1']);

  const observed = new Map();
  let fault;
  const provider = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    if (!request.url.includes('/chat/completions')) return response.end('{}');
    try {
      const body = JSON.parse(Buffer.concat(chunks));
      const catalog = (body.tools ?? []).map(tool => tool.function?.name);
      const workspace = names.find(name => body.messages.some(message =>
        message.role === 'user' && JSON.stringify(message.content).includes('workspace-' + name)));
      const tool = alias + '_retain_memory';
      let delta = { role: 'assistant', content: 'fixture complete' };
      let finish = 'stop';
      if (workspace && catalog.includes(tool)) {
        const result = body.messages.find(message => message.role === 'tool' && message.tool_call_id === 'call_' + workspace);
        const context = body.messages.find(message => message.role === 'tool' && message.tool_call_id === 'context_' + workspace);
        if (result) {
          assert.match(JSON.stringify(result.content), /"ok"|\\"ok\\"/);
          observed.set(workspace, catalog.filter(name => name?.startsWith(alias)).sort());
        } else {
          if (context) assert.match(JSON.stringify(context.content), /OpenCode context fixture/);
          delta = { role: 'assistant', tool_calls: [{
            index: 0, id: (context ? 'call_' : 'context_') + workspace, type: 'function',
            function: context ? { name: tool, arguments: JSON.stringify({ content: 'Memory from ' + workspace }) }
              : { name: alias + '_memory_context', arguments: '{}' },
          }] };
          finish = 'tool_calls';
        }
      }
      const base = { id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture' };
      response.setHeader('content-type', 'text/event-stream');
      response.end([
        { ...base, choices: [{ index: 0, delta, finish_reason: null }] },
        { ...base, choices: [{ index: 0, delta: {}, finish_reason: finish }] },
      ].map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') + 'data: [DONE]\n\n');
    } catch (error) {
      fault ??= error;
      response.writeHead(400).end('{}');
    }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  t.after(() => { provider.closeAllConnections(); provider.close(); });
  const baseURL = 'http://127.0.0.1:' + provider.address().port + '/v1';
  writeFileSync(join(config, 'opencode.json'), JSON.stringify({
    providers: { local: {
      name: 'Local fixture', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL },
      models: { fixture: { modelID: 'fixture', capabilities: { tools: true, input: ['text'], output: ['text'] }, limit: { context: 32768, output: 1024 } } },
    } },
    mcp: { servers: { [alias]: {
      type: 'local', cwd: '.', codemode: false,
      command: [process.execPath, join(install, 'mcp/launch.js'), '--source', 'opencode', '--config', userConfig],
    } } },
  }));
  const env = {
    PATH: process.env.PATH, HOME: home, TERM: 'dumb', XDG_CONFIG_HOME: join(home, 'config'),
    XDG_DATA_HOME: join(home, 'data'), XDG_CACHE_HOME: join(home, 'cache'), XDG_STATE_HOME: join(home, 'state'),
    OPENCODE_DISABLE_FREE_MODELS: '1',
  };
  for (const [index, workspace] of names.entries()) {
    const cwd = projects[index];
    const { stdout, stderr } = await exec(host, [
      'run', '--standalone', '--auto', '--model', 'local/fixture', '--format', 'json', 'Check workspace-' + workspace,
    ], { cwd, env, timeout: 35000 });
    if (fault) throw fault;
    assert.deepEqual(observed.get(workspace), ['memory_context', 'recall_memory', 'remove_memory', 'retain_memory', 'retrieve_memory'].map(name => alias + '_' + name),
      (stdout + stderr).slice(-2500));
  }
  for (const [index, workspace] of names.entries()) {
    const store = open(join(projects[index], '.nanomneme/memory.db'), { create: false, readOnly: true });
    try {
      assert.deepEqual(store.retrieve({}).items.map(row => [row.content, row.metadata.source]),
        [['Memory from ' + workspace, 'opencode']]);
    } finally { store.close(); }
  }
});
