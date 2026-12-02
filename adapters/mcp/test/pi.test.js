import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { open } from '@openlines/nmnm-core';
import { packMcp } from '../scripts/pack.js';

const exec = promisify(execFile);
const host = process.env.NMNM_MCP_PI;
const alias = 'nanomneme_mcp';
const prefix = 'mcp__' + alias + '__';
const tools = ['memory_context', 'recall_memory', 'remove_memory', 'retain_memory', 'retrieve_memory'].map(name => prefix + name);

test('Pi built-in MCP runs the four memory tools from a standalone archive', {
  skip: !host && 'Set NMNM_MCP_PI to the native Pi executable',
  timeout: 90000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'nmnm-mcp-pi-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home');
  const agent = join(home, 'pi-agent');
  const data = join(home, '.local/share/nanomneme');
  const project = join(root, 'first project');
  const other = join(root, 'second project');
  const install = join(root, 'archive with spaces');
  for (const path of [agent, data, project, other, install]) mkdirSync(path, { recursive: true });
  execFileSync('tar', ['-xzf', process.env.NMNM_MCP_ARCHIVE || packMcp(root), '-C', install, '--strip-components=1']);
  writeFileSync(join(data, 'config.jsonc'), '{"logging":{"enabled":true}}');
  const log = join(data, 'logs/nmnm-mcp.jsonl');
  const config = join(home, 'pi mcp config.jsonc');
  writeFileSync(config, '{"autoretention":{"enabled":true,"always_ask":["Pi context fixture"]}}');
  const env = { PATH: process.env.PATH, HOME: home, TERM: 'dumb', PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1', PI_TELEMETRY: '0' };
  function cli(args, cwd = project) {
    const child = exec(host, args, { cwd, env, timeout: 25000 });
    child.child.stdin.end();
    return child;
  }

  await cli(['mcp', 'add', alias, '--exposure', 'direct', '--cwd', '.', '--', process.execPath,
    join(install, 'mcp/launch.js'), '--source', 'pi', '--config', config]);
  assert.match((await cli(['mcp', 'list'])).stdout, /nanomneme_mcp.*connected.*5 tools/i);
  assert.equal(existsSync(log), false);

  let actions, results, fault;
  const provider = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    if (!request.url.endsWith('/chat/completions')) return response.end('{}');
    try {
      const body = JSON.parse(Buffer.concat(chunks));
      assert.deepEqual(body.tools.filter(tool => tool.function.name.startsWith(prefix)).map(tool => tool.function.name).sort(), tools);
      const returned = body.messages.filter(message => message.role === 'tool');
      if (returned.length > results.length) {
        assert.equal(returned.length, results.length + 1);
        const { content, tool_call_id: id } = returned.at(-1);
        assert.equal(id, 'call_' + results.length);
        results.push(JSON.parse(typeof content === 'string' ? content : content.map(part => part.text).join('')));
      }

      const current = actions[results.length];
      const delta = current ? { role: 'assistant', tool_calls: [{
        index: 0, id: 'call_' + results.length, type: 'function',
        function: {
          name: prefix + (current[0] === 'context' ? 'memory_context' : current[0] + '_memory'),
          arguments: JSON.stringify(current[1](results)),
        },
      }] } : { role: 'assistant', content: 'fixture complete' };
      const base = { id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture' };
      response.setHeader('content-type', 'text/event-stream');
      response.end([
        { ...base, choices: [{ index: 0, delta, finish_reason: null }] },
        { ...base, choices: [{ index: 0, delta: {}, finish_reason: current ? 'tool_calls' : 'stop' }] },
      ].map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') + 'data: [DONE]\n\n');
    } catch (error) {
      fault ??= error;
      response.writeHead(400).end('{}');
    }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  t.after(() => { provider.closeAllConnections(); provider.close(); });
  writeFileSync(join(agent, 'models.json'), JSON.stringify({
    providers: { 'nmnm-fixture': {
      baseUrl: 'http://127.0.0.1:' + provider.address().port + '/v1', api: 'openai-completions', apiKey: 'synthetic',
      models: [{ id: 'fixture', contextWindow: 32768, maxTokens: 1024 }],
    } },
  }));
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({ retry: { enabled: false }, compaction: { enabled: false } }));

  async function run(cwd, calls) {
    actions = calls;
    results = [];
    fault = undefined;
    const output = await cli([
      '--print', '--no-session', '--offline', '--no-extensions', '-e', 'builtin:mcp',
      '--no-builtin-tools', '--no-approve', '--provider', 'nmnm-fixture', '--model', 'fixture',
      'Execute the scripted memory workflow.',
    ], cwd).catch(error => { throw fault ?? error; });
    if (fault) throw fault;
    assert.match(output.stdout, /fixture complete/);
    assert.equal(results.length, calls.length);
    return results;
  }

  const content = 'Pi standalone fixture 🧪';
  const [context] = await run(project, [['context', () => ({})]]);
  assert.match(context.text, /Pi context fixture/);
  assert.equal(existsSync(join(project, '.nanomneme')), false);
  const [retained, recalled, retrieved, removed, absent, persistent] = await run(project, [
    ['retain', () => ({ content })],
    ['recall', ([retained]) => ({ id: retained.id })],
    ['retrieve', () => ({ query: 'standalone' })],
    ['remove', ([retained]) => ({ id: retained.id })],
    ['recall', ([retained]) => ({ id: retained.id })],
    ['retain', () => ({ content: 'Pi restart fixture' })],
  ]);
  assert.equal(recalled.record.content, content);
  assert.equal(recalled.record.metadata.source, 'pi');
  assert.deepEqual(retrieved.items.map(row => row.id), [retained.id]);
  assert.equal(removed.status, 'ok');
  assert.equal(absent.status, 'not_found');

  const recall = ['recall', () => ({ id: persistent.id })];
  assert.equal((await run(other, [recall]))[0].status, 'not_found');
  assert.equal(existsSync(join(other, '.nanomneme')), false);
  assert.equal((await run(project, [recall]))[0].record.content, 'Pi restart fixture');

  await cli(['mcp', 'remove', alias]);
  assert.doesNotMatch((await cli(['mcp', 'list'])).stdout, /nanomneme_mcp/);
  const store = open(join(project, '.nanomneme/memory.db'), { create: false, readOnly: true });
  try {
    assert.equal(store.recall({ id: persistent.id }).metadata.source, 'pi');
    assert.ok(store.export().find(row => row.id === retained.id).removed_at);
  } finally { store.close(); }
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n').map(line => {
    const row = JSON.parse(line);
    return [row.service.component, row.operation, row.status];
  }), [
    ['nmnm-mcp', 'retain', 'ok'], ['nmnm-mcp', 'recall', 'ok'], ['nmnm-mcp', 'retrieve', 'ok'],
    ['nmnm-mcp', 'remove', 'ok'], ['nmnm-mcp', 'recall', 'not_found'], ['nmnm-mcp', 'retain', 'ok'],
    ['nmnm-mcp', 'recall', 'not_found'], ['nmnm-mcp', 'recall', 'ok'],
  ]);
});
