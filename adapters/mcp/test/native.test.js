import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { promisify } from 'node:util';
import { open } from '@openlines/nmnm-core';
import { packMcp } from '../scripts/pack.js';
const exec = promisify(execFile);
const hosts = { claude: process.env.NMNM_CLAUDE_NATIVE, codex: process.env.NMNM_CODEX_NATIVE };
const terminalPython = process.env.NMNM_MCP_TERMINAL_PYTHON;
const terminalHost = process.env.NMNM_MCP_TERMINAL_HOST;
const tools = ['memory_context', 'recall_memory', 'remove_memory', 'retain_memory', 'retrieve_memory'];
const prompt = 'Execute the scripted local memory workflow.';
const fixtureKey = 'fixture-placeholder';

const alias = 'nanomneme_mcp';
const prefix = 'mcp__' + alias;

function registration(kind, env, project, args) {
  return execFileSync(hosts[kind], ['mcp', ...args], { cwd: project, env, encoding: 'utf8', timeout: 12000, stdio: ['ignore', 'pipe', 'pipe'] });
}

function launchSettings(kind, env) {
  const binding = kind === 'claude' ? ['--source', 'claude-code', '--project-env', 'CLAUDE_PROJECT_DIR']
    : ['--source', 'codex', '--session-env', 'CODEX_THREAD_ID', '--session-env', 'CODEX_SESSION_ID'];
  return [...binding, '--config', join(env.HOME, 'mcp user settings.jsonc')];
}

function register(kind, env, project, name, path) {
  const scope = kind === 'claude' ? ['--scope', 'user'] : [];
  registration(kind, env, project, ['add', ...scope, name, '--', process.execPath, path,
    ...launchSettings(kind, env)]);
}

function sse(response, events) {
  response.setHeader('content-type', 'text/event-stream');
  response.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));
}

function responseEvents(kind, id, call) {
  if (kind === 'claude') {
    const usage = { input_tokens: 10, output_tokens: 1 };
    const message = { id, type: 'message', role: 'assistant', model: 'local-fixture', content: [], stop_reason: null, usage };
    const content_block = call
      ? { type: 'tool_use', id, name: call.name, input: {} }
      : { type: 'text', text: '' };
    const delta = call
      ? { type: 'input_json_delta', partial_json: JSON.stringify(call.args) }
      : { type: 'text_delta', text: 'fixture proof complete' };
    return [
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block },
      { type: 'content_block_delta', index: 0, delta },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn' }, usage },
      { type: 'message_stop' },
    ];
  }
  const item = call
    ? { type: 'function_call', id, call_id: id, name: call.name, namespace: call.namespace,
      arguments: JSON.stringify(call.args), status: 'completed' }
    : { type: 'message', id, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'fixture proof complete', annotations: [] }] };
  const completed = { id: 'resp_' + id, object: 'response', status: 'completed', output: [item],
    usage: { input_tokens: 10, output_tokens: 1, total_tokens: 11 } };
  return [
    { type: 'response.created', response: { ...completed, status: 'in_progress', output: [] } },
    { type: 'response.output_item.added', output_index: 0, item },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: completed },
  ];
}

function outputFor(kind, body, id) {
  const result = kind === 'claude'
    ? body.messages.flatMap(message => Array.isArray(message.content) ? message.content : [])
      .find(block => block.type === 'tool_result' && block.tool_use_id === id)
    : body.input.find(item => item.type === 'function_call_output' && item.call_id === id);
  assert(result, 'Host did not return tool output to the provider');
  const content = result.output ?? result.content;
  const text = Array.isArray(content) ? content.map(block => block.text ?? '').join('\n') : content;
  assert.equal(typeof text, 'string');
  const payload = kind === 'codex' ? text.replace(/^Wall time: [^\n]*\nOutput:\s*/, '') : text;
  try {
    const value = JSON.parse(payload);
    const toolText = Array.isArray(value?.content) ? value.content.find(block => block.type === 'text')?.text : undefined;
    return toolText === undefined ? value : JSON.parse(toolText);
  } catch { return payload; }
}

async function run(kind, { artifact, project, env, actions, approveRemoval = true, decision, session, serverPidPath }) {
  const results = [];
  const id = 'fixture_' + randomUUID() + '_';
  let requests = 0;
  let fault;
  const provider = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    if (/count_tokens/.test(request.url)) return response.end('{"input_tokens":10}');
    if (!/\/(messages|responses)(\?|$)/.test(request.url)) return response.end('{}');
    try {
      const body = JSON.parse(Buffer.concat(chunks));
      const messages = kind === 'claude' ? body.messages : body.input;
      const hasMemoryTools = body.tools?.some(tool => tool.name?.startsWith(prefix));
      if (decision && (!hasMemoryTools || !JSON.stringify(messages).includes(prompt))) {
        sse(response, responseEvents(kind, id + 'aux', null));
        return;
      }
      const n = requests++;
      if (n) {
        try {
          results.push(outputFor(kind, body, id + (n - 1)));
        } catch (error) {
          const types = messages.map(message => message.type ?? message.role).join(', ');
          throw new Error(`${kind} request ${n} after ${actions[n - 1]?.operation}, decision=${decision ?? 'none'}, resume=${Boolean(session?.id)}: ${error.message} (${types})`, { cause: error });
        }
      }
      let catalog, namespace;
      if (kind === 'claude') {
        catalog = body.tools.filter(tool => tool.name?.startsWith(prefix + '__'));
      } else {
        const group = body.tools.find(tool => tool.name === prefix && tool.type === 'namespace');
        namespace = group?.name;
        catalog = group?.tools ?? body.tools.filter(tool => tool.name?.startsWith(prefix + '__'));
      }
      if (n === 0) assert.deepEqual(catalog.map(tool => tool.name.split('__').at(-1)).sort(), tools,
        'Native provider catalog: ' + body.tools.map(tool => tool.name).join(', '));
      const action = actions[n];
      const name = action?.operation === 'context' ? 'memory_context' : action?.operation + '_memory';
      const tool = action && catalog.find(tool => tool.name.split('__').at(-1) === name);
      if (action) assert(tool, 'Expected operation missing from native catalog: ' + action.operation);
      const call = action ? { name: tool.name, namespace, args: action.args(results) } : null;
      sse(response, responseEvents(kind, id + n, call));
    } catch (error) {
      fault ??= error;
      response.writeHead(400).end('{"error":{"message":"Local fixture assertion failed"}}');
    }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const endpoint = 'http://127.0.0.1:' + provider.address().port;
  try {
    let args, overrides;
    if (kind === 'claude') {
      const allow = tools.filter(name => (approveRemoval && !decision) || name !== 'remove_memory')
        .map(name => prefix + '__' + name).join(',');
      args = [...(decision ? [] : ['--print', '--output-format', 'json']), '--model', 'local-fixture',
        '--setting-sources', 'user', '--allowedTools', allow, ...(!approveRemoval && !decision ? ['--permission-mode', 'dontAsk'] : []),
        ...(decision ? ['--permission-mode', 'acceptEdits'] : []),
        ...(session?.id ? ['--resume', session.id] : []),
        ...(decision ? [] : ['--', prompt])];
      overrides = { ANTHROPIC_API_KEY: fixtureKey, ANTHROPIC_BASE_URL: endpoint,
        ENABLE_TOOL_SEARCH: 'false', MCP_CONNECTION_NONBLOCKING: '0' };
    } else {
      const serverArgs = [artifact, ...launchSettings('codex', env)];
      if (serverPidPath) {
        const preload = `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(serverPidPath)}, String(process.pid))`;
        serverArgs.unshift('--import', 'data:text/javascript,' + encodeURIComponent(preload));
      }
      const config = [
        'model_provider="fixture"', `model_providers.fixture={name="Fixture",base_url="${endpoint}/v1",wire_api="responses",requires_openai_auth=false,supports_websockets=false}`,
        ...(serverPidPath ? ['mcp_servers.' + alias + '.args=' + JSON.stringify(serverArgs)] : []),
        'mcp_servers.' + alias + '.required=true',
        'mcp_servers.' + alias + '.tools.retain_memory.approval_mode="approve"',
        'mcp_servers.' + alias + '.tools.remove_memory.approval_mode=' + JSON.stringify(approveRemoval && !decision ? 'approve' : 'prompt'),
      ];
      const mode = decision ? ['-a', 'on-request', '-c', 'projects.' + JSON.stringify(realpathSync(project)) + '.trust_level="trusted"']
        : ['exec', session ? '--json' : '--ephemeral', '--skip-git-repo-check'];
      args = [...mode, '--sandbox', 'read-only',
        '-C', project, '-m', 'local-fixture', ...config.flatMap(value => ['-c', value]),
        '--disable', 'memories', ...(session?.id ? ['resume', session.id] : []), prompt];
      overrides = {};
    }
    let output;
    try {
      const program = decision ? terminalPython : hosts[kind];
      const argv = decision ? [fileURLToPath(new URL('./terminal.py', import.meta.url)), kind, decision, hosts[kind], ...args] : args;
      const child = exec(program, argv, {
        cwd: project, env: { ...env, ...overrides }, timeout: 45000,
      });
      child.child.stdin.end();
      output = await child;
    } catch (error) {
      const diagnostic = (error.stderr || error.stdout || error.message).slice(-2400);
      throw new Error(fault ? fault.message + '\n' + diagnostic : diagnostic, { cause: fault ?? error });
    }
    if (fault) throw fault;
    if (kind === 'claude' && !decision) {
      const result = JSON.parse(output.stdout);
      assert.equal(result.is_error, false, output.stdout);
      if (session) session.id = result.session_id;
    }
    if (kind === 'codex' && session) {
      const event = output.stdout.trim().split('\n').map(JSON.parse).find(item => item.type === 'thread.started');
      session.id = event?.thread_id ?? session.id;
    }
    if (kind === 'claude' && decision === 'deny' && JSON.parse(output.stdout).interrupted) {
      assert.equal(results.length, 0, 'Claude should end the denied turn at the terminal');
      return ['Claude terminal denied the MCP call'];
    }
    assert.equal(results.length, actions.length, output.stderr);
    return results;
  } finally {
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
}

const action = (operation, args) => ({ operation, args: typeof args === 'function' ? args : () => args });

test('installed native Claude and Codex execute cross-harness memory journeys', {
  skip: hosts.claude && hosts.codex ? false : 'Set NMNM_CLAUDE_NATIVE and NMNM_CODEX_NATIVE to actual CLI paths',
  timeout: 180000,
}, async t => {
  const sandbox = mkdtempSync(join(tmpdir(), 'nmnm-native-shared-'));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const home = join(sandbox, 'home');
  const project = join(sandbox, 'project with spaces');
  const isolated = join(sandbox, 'isolated');
  const data = join(home, '.local/share/nanomneme');
  const codexHome = join(home, '.codex');
  for (const path of [project, isolated, data, codexHome]) mkdirSync(path, { recursive: true });
  // Keep Codex marketplace sync out of the disposable MCP-only profile.
  writeFileSync(join(codexHome, 'config.toml'), '[features]\nplugins = false\n');
  const env = { HOME: home, PATH: process.env.PATH, TERM: 'dumb', TMPDIR: sandbox,
    CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: join(home, '.claude'),
    DISABLE_TELEMETRY: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  writeFileSync(join(data, 'config.jsonc'), '{"logging":{"enabled":true}}');
  writeFileSync(join(home, 'mcp user settings.jsonc'), '{"autoretention":{"enabled":true,"always_ask":["Native context fixture"]}}');
  const install = join(sandbox, 'standalone archive');
  mkdirSync(install);
  const archive = process.env.NMNM_MCP_ARCHIVE || packMcp(sandbox);
  execFileSync('tar', ['-xzf', archive, '-C', install, '--strip-components=1']);
  const artifact = join(install, 'mcp/launch.js');
  for (const kind of Object.keys(hosts)) register(kind, env, project, alias, artifact);
  const invoke = (kind, actions, cwd = project) => run(kind, { artifact, env, project: cwd, actions });
  for (const kind of Object.keys(hosts)) {
    const [context] = await invoke(kind, [action('context', {})]);
    assert.match(context.text, /Native context fixture/);
  }
  assert.equal(existsSync(join(project, '.nanomneme')), false);
  const content = 'Claude handoff 🧪 ' + 'Unicode東京🧪 '.repeat(280);
  const globalContent = 'Shared global decision';
  const [claude, global, search, recalled] = await invoke('claude', [
    action('retain', { content }),
    action('retain', { content: globalContent, store: 'global' }),
    action('retrieve', { query: 'handoff' }),
    action('recall', r => ({ id: r[0].id, content_limit: 256 })),
  ]);
  assert.equal(search.items[0].id, claude.id);
  assert.equal(typeof recalled.record_json, 'string');

  const codexRef = await invoke('codex', [
    action('recall', { id: claude.id, content_limit: 256 }),
    action('recall', r => ({ id: claude.id, content_offset: r[0].next_offset })),
    action('recall', { id: global.id, store: 'global' }),
    action('retain', { id: claude.id, content: 'Codex patched handoff' }),
    action('retain', { content: 'Codex-created note' }),
    action('retain', { content: 'Codex global note', store: 'global' }),
    action('retrieve', { query: 'handoff' }),
    action('remove', r => ({ id: r[4].id })),
    action('retain', r => ({ id: r[4].id, content: 'Codex restored note' })),
  ]);
  for (const index of [3, 4, 5, 7, 8]) assert.equal(codexRef[index].status, 'ok', JSON.stringify(codexRef[index]));
  assert.equal(typeof codexRef[0].record_json, 'string', JSON.stringify(codexRef[0]).slice(0, 300));
  assert.equal(typeof codexRef[1].record_json, 'string', JSON.stringify(codexRef[1]).slice(0, 300));
  assert.equal(JSON.parse(codexRef[0].record_json + codexRef[1].record_json).content, content.trim());
  assert.equal(codexRef[2].record.content, globalContent);
  assert.equal(codexRef[2].record.metadata.source, 'claude-code');
  assert.equal(codexRef[6].items[0].id, claude.id);
  assert.equal(codexRef[7].status, 'ok');
  const id = codexRef[4].id;
  const [[handoff, removed, missing], [isolatedResult]] = await Promise.all([
    invoke('claude', [action('recall', { id }), action('remove', { id }), action('recall', { id })]),
    invoke('codex', [action('recall', { id })], isolated),
  ]);
  assert.equal(handoff.record.metadata.source, 'codex');
  assert.equal(handoff.record.content, 'Codex restored note');
  assert.equal(removed.status, 'ok');
  assert.equal(missing.status, 'not_found');
  assert.equal(isolatedResult.status, 'not_found');
  assert.equal(existsSync(join(isolated, '.nanomneme')), false);
  for (const kind of ['claude', 'codex']) {
    const [invalid] = await invoke(kind, [action('recall', { id: 42 })]);
    assert.match(JSON.stringify(invalid), /invalid|expected|argument|string/i);
    const [denied] = await run(kind, { artifact, env, project, approveRemoval: false,
      actions: [action('remove', { id: claude.id })] });
    assert.match(JSON.stringify(denied), /denied|reject|approv|permission/i);
  }
  const stored = open(join(project, '.nanomneme/memory.db'), { create: false, readOnly: true });
  try {
    assert.equal(stored.recall({ id: claude.id }).metadata.source, 'claude-code');
    assert.equal(stored.recall({ id: claude.id }).content, 'Codex patched handoff');
    assert.equal(stored.export().find(record => record.id === id).removed_at !== null, true);
  } finally { stored.close(); }
  const log = join(data, 'logs/nmnm-mcp.jsonl');
  const logs = readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(logs.length, 17);
  assert(logs.every(row => row.service.component === 'nmnm-mcp' && row.schema === 'logslines/v1'));
  assert.deepEqual(logs.map(row => row.operation).sort(), [
    'retain', 'retain', 'retrieve', 'recall', 'recall', 'recall', 'recall', 'retain', 'retain',
    'retain', 'retrieve', 'remove', 'retain', 'recall', 'remove', 'recall', 'recall',
  ].sort());
  for (const kind of ['claude', 'codex']) {
    const session = {};
    const params = { artifact, env, project, session, actions: [action('recall', { id: claude.id })] };
    await run(kind, params);
    assert.equal(typeof session.id, 'string');
    const sessionId = session.id;
    const [resumed] = await run(kind, params);
    assert.equal(session.id, sessionId);
    assert.equal((resumed.record ?? resumed).content, 'Codex patched handoff');
  }
  const pidPath = join(sandbox, 'server.pid');
  const [committed, interrupted] = await run('codex', {
    artifact, env, project, serverPidPath: pidPath,
    actions: [
      action('retain', { content: 'Native interrupted connection fixture' }),
      action('recall', results => {
        const pid = Number(readFileSync(pidPath, 'utf8'));
        assert(pid > 1 && Number.isInteger(pid));
        process.kill(pid, 'SIGKILL');
        return { id: results[0].id };
      }),
    ],
  });
  if (interrupted.status !== 'ok') assert.match(JSON.stringify(interrupted), /connection|transport|closed|failed/i);
  const [recovered] = await invoke('codex', [action('recall', { id: committed.id })]);
  assert.equal(recovered.record.content, 'Native interrupted connection fixture');
  if (terminalPython) {
    // Pre-trust only the disposable workspace so the approval test reaches the MCP dialog.
    const configPath = join(env.CLAUDE_CONFIG_DIR, '.claude.json');
    const config = JSON.parse(readFileSync(configPath));
    const key = realpathSync(project);
    config.hasCompletedOnboarding = true;
    config.theme = 'dark';
    config.customApiKeyResponses = { approved: [fixtureKey], rejected: [] };
    config.projects ??= {};
    config.projects[key] = { ...config.projects[key], hasTrustDialogAccepted: true };
    writeFileSync(configPath, JSON.stringify(config));
    const selected = terminalHost ? [terminalHost] : Object.keys(hosts);
    for (const kind of selected) {
      assert(Object.hasOwn(hosts, kind), 'Unknown terminal fixture host');
      const shared = { artifact, env, project };
      const [entry] = await run(kind, { ...shared, actions: [action('retain', { content: 'Terminal approval fixture' })] });
      const actions = [action('remove', { id: entry.id })];
      const before = readFileSync(log, 'utf8');
      const [denied] = await run(kind, { ...shared, actions, decision: 'deny' });
      assert.match(JSON.stringify(denied), /denied|declin|reject|approv|permission|cancel/i);
      assert.equal(readFileSync(log, 'utf8'), before);
      const [allowed] = await run(kind, { ...shared, actions, decision: 'allow' });
      assert.equal(allowed.status, 'ok');
      const entries = readFileSync(log, 'utf8').slice(before.length).trim().split('\n').map(JSON.parse);
      assert.deepEqual(entries.map(row => [row.operation, row.status]), [['remove', 'ok']]);
    }
    t.diagnostic('Interactive approvals and denials passed for ' + selected.join(', '));
  }
  for (const kind of Object.keys(hosts)) {
    const other = 'coexisting_memory';
    register(kind, env, project, other, artifact);
    const before = registration(kind, env, project, ['get', other]);
    const scope = kind === 'claude' ? ['--scope', 'user'] : [];
    registration(kind, env, project, ['remove', ...scope, alias]);
    assert.throws(() => registration(kind, env, project, ['get', alias]));
    assert.equal(registration(kind, env, project, ['get', other]), before);
  }
  const db = open(join(project, '.nanomneme/memory.db'), { create: false, readOnly: true });
  try { assert.equal(db.recall({ id: claude.id }).content, 'Codex patched handoff'); }
  finally { db.close(); }
});
