import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { promisify } from 'node:util';
import { open } from '@openlines/nmnm-core';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const exec = promisify(execFile);
const entry = fileURLToPath(new URL('../mcp/launch.js', import.meta.url));
const absent = '00000000-0000-4000-8000-000000000000';

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'nmnm-standalone-mcp-'));
  const project = join(home, 'project with spaces');
  mkdirSync(project);
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return { home, project };
}

async function connect(t, { home, project }, source, env = {}, launchOptions = []) {
  const client = new Client({ name: 'nmnm-standalone-test', version: '1.0.0' }, {
    versionNegotiation: { mode: { pin: '2026-07-28' } },
  });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [entry, '--source', source, ...launchOptions],
    cwd: project, stderr: 'pipe',
    env: { HOME: home, ...env },
  });
  t.after(() => client.close());
  let stderr = '';
  transport.stderr.on('data', chunk => { stderr += chunk; });
  try { await client.connect(transport); }
  catch (error) { throw new Error(stderr || error.message, { cause: error }); }
  assert.equal(client.getNegotiatedProtocolVersion(), '2026-07-28');
  return client;
}

function decode(response) {
  assert.notEqual(response.isError, true, JSON.stringify(response));
  return JSON.parse(response.content[0].text);
}

function call(client, operation, args = {}) {
  return client.callTool({ name: operation + '_memory', arguments: args });
}

test('tool discovery marks retention and removal as potentially destructive', async t => {
  const client = await connect(t, fixture(t), 'test-harness');
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name, annotations }) => [name, annotations.readOnlyHint, annotations.destructiveHint]), [
    ['retain_memory', false, true],
    ['recall_memory', true, false],
    ['retrieve_memory', true, false],
    ['remove_memory', false, true],
    ['memory_context', true, false],
  ]);
});

test('standalone launch configurations share one tool contract and preserve record provenance', { timeout: 15000 }, async t => {
  const f = fixture(t);
  const other = join(f.home, 'other');
  mkdirSync(other);
  const [claude, codex, isolated] = await Promise.all([
    connect(t, { ...f, project: other }, 'claude-code', { CLAUDE_PROJECT_DIR: f.project }, ['--project-env', 'CLAUDE_PROJECT_DIR']),
    connect(t, f, 'codex', { CLAUDE_PROJECT_DIR: other, NMNM_PROJECT_DIR: other, PWD: other }),
    connect(t, { ...f, project: other }, 'codex'),
  ]);
  assert.deepEqual(await claude.listTools(), await codex.listTools());
  for (const client of [claude, codex]) {
    assert.deepEqual((await client.listTools()).tools.map(tool => tool.name),
      ['retain_memory', 'recall_memory', 'retrieve_memory', 'remove_memory', 'memory_context']);
    await Promise.all([call(client, 'recall', { id: absent }), call(client, 'retrieve'), call(client, 'remove', { id: absent })]);
  }
  assert.equal(existsSync(join(f.project, '.nanomneme')), false);
  const content = 'Shared Unicode memory 🧪'.repeat(240);
  const { id } = decode(await call(claude, 'retain', { content, metadata: { source: 'untrusted' } }));
  const page = decode(await call(codex, 'recall', { id }));
  assert.equal(typeof page.record_json, 'string');
  assert.ok(page.next_offset > 0);
  const rest = decode(await call(claude, 'recall', { id, content_offset: page.next_offset }));
  assert.equal(rest.updated_at, page.updated_at);
  const original = JSON.parse(page.record_json + rest.record_json);
  assert.equal(original.content, content);
  assert.equal(original.metadata.source, 'claude-code');
  assert.equal(decode(await call(isolated, 'recall', { id })).status, 'not_found');
  await call(codex, 'retain', { id, content: 'Patched by Codex' });
  const patched = decode(await call(claude, 'recall', { id }));
  assert.equal(patched.record.content, 'Patched by Codex');
  assert.equal(patched.record.metadata.source, 'claude-code');
  assert.equal(decode(await call(codex, 'remove', { id })).status, 'ok');
  assert.equal(decode(await call(claude, 'recall', { id })).status, 'not_found');
  assert.equal(existsSync(join(other, '.nanomneme')), false);

  await Promise.all([
    call(claude, 'retain', { store: 'global', content: 'Claude global' }).then(decode),
    call(codex, 'retain', { store: 'global', content: 'Codex global' }).then(decode),
  ]);
  assert.equal(decode(await call(codex, 'retrieve', { store: 'global' })).total, 2);
  assert.equal(existsSync(join(f.home, '.local/share/nanomneme/logs')), false);
});

test('invalid launch configuration fails before storage or protocol output', async t => {
  const f = fixture(t);
  for (const [args, reason] of [
    [[], /--source/],
    [['--harness', 'codex'], /--harness/],
    [['--source', 'Bad Label'], /--source/],
    [['--source', 'agent', '--project-env', 'MISSING_DIR'], /MISSING_DIR/],
    [['--source', 'agent', '--project-env', 'RELATIVE_DIR'], /RELATIVE_DIR/],
    [['--source', 'agent', '--project-env', 'RELATIVE_DIR', '--project-dir', f.project], /--project-dir.*--project-env/],
    [['--source', 'agent', '--session-env', 'a=b'], /--session-env/],
  ]) {
    await assert.rejects(exec(process.execPath, [entry, ...args], {
      cwd: f.project, env: { HOME: f.home, RELATIVE_DIR: '.' }, timeout: 5000,
    }), error => {
      assert.equal(error.stdout, '');
      assert.match(error.stderr, /Nanomneme MCP startup failed/);
      assert.match(error.stderr, reason);
      return true;
    });
    assert.equal(existsSync(join(f.project, '.nanomneme')), false);
  }
});

test('standalone uses one private Logslines stream and adopts user settings on restart', { timeout: 15000 }, async t => {
  const f = fixture(t);
  const base = join(f.home, '.local/share/nanomneme');
  const settings = join(base, 'nmnm-mcp.jsonc');
  mkdirSync(base, { recursive: true });
  writeFileSync(join(base, 'config.jsonc'), '{"logging":{"enabled":false}}');
  writeFileSync(settings, '{"logging":{"enabled":true}}');
  const log = join(base, 'logs/nmnm-mcp.jsonl');
  const first = await connect(t, f, 'codex', {
    THREAD_HINT: '   ', SESSION_HINT: 'fixture-thread', OTHER_HINT: 'ignored',
  }, ['--session-env', 'THREAD_HINT', '--session-env', 'SESSION_HINT', '--session-env', 'OTHER_HINT']);
  await first.listTools();
  assert.equal((await call(first, 'remove', { id: 'invalid' })).isError, true);
  assert.equal(existsSync(log), false);
  assert.equal(decode(await call(first, 'retrieve')).total, 0);
  assert.equal(decode(await call(first, 'remove', { id: absent })).status, 'not_found');
  assert.equal((await call(first, 'retain', { id: absent, content: 'No target' })).isError, true);
  assert.equal(existsSync(join(f.project, '.nanomneme')), false);
  writeFileSync(settings, '{invalid');
  const { id } = decode(await call(first, 'retain', { content: 'Fixture log payload sentinel' }));
  await first.close();
  const second = await connect(t, f, 'codex');
  assert.equal(decode(await call(second, 'recall', { id })).status, 'ok');
  const bytes = readFileSync(log, 'utf8');
  assert.equal(bytes.includes('Fixture log payload sentinel'), false);
  const entries = bytes.trim().split('\n').map(JSON.parse);
  assert.deepEqual(entries.map(e => [e.operation, e.status]),
    [['retrieve', 'empty'], ['remove', 'not_found'], ['retain', 'failed'], ['retain', 'ok']]);
  assert.equal(entries[2].error.message, 'Patch target does not exist');
  assert.equal(entries[2].error.retryable, false);
  for (const row of entries) {
    assert.deepEqual(Object.keys(row).sort(), [
      'attributes', 'context', 'duration_ms', 'error', 'event', 'level', 'message',
      'operation', 'schema', 'service', 'status', 'timestamp',
    ]);
    assert.equal(row.schema, 'logslines/v1');
    assert.equal(row.service.component, 'nmnm-mcp');
    assert.deepEqual(row.context, { session_id: 'fixture-thread' });
    assert.deepEqual(row.attributes, {});
  }
  assert.equal(statSync(log).mode & 0o777, 0o600);
  assert.equal(statSync(join(base, 'logs')).mode & 0o777, 0o700);
});

test('a new harness integrates through launch settings alone', { timeout: 15000 }, async t => {
  const f = fixture(t);
  const base = join(f.home, '.local/share/nanomneme');
  mkdirSync(base, { recursive: true });
  writeFileSync(join(base, 'nmnm-mcp.jsonc'), '{"logging":{"enabled":true}}');
  const client = await connect(t, f, 'test-harness', { CODEX_THREAD_ID: 'unconfigured' });
  const { id } = decode(await call(client, 'retain', { content: 'External binding sentinel' }));
  assert.equal(decode(await call(client, 'recall', { id })).record.metadata.source, 'test-harness');
  assert.equal(decode(await call(client, 'retrieve', { query: 'sentinel' })).items[0].id, id);
  assert.equal(decode(await call(client, 'remove', { id })).status, 'ok');
  const entries = readFileSync(join(f.home, '.local/share/nanomneme/logs/nmnm-mcp.jsonl'), 'utf8')
    .trim().split('\n').map(JSON.parse);
  assert.deepEqual(entries.map(e => e.operation), ['retain', 'recall', 'retrieve', 'remove']);
  assert.ok(entries.every(e => e.context.session_id === null && e.service.component === 'nmnm-mcp'));
});

test('project opt-in and a failed user-enabled sink leave operations available', { timeout: 15000 }, async t => {
  const f = fixture(t);
  const base = join(f.home, '.local/share/nanomneme');
  const settings = join(base, 'nmnm-mcp.jsonc');
  mkdirSync(join(f.project, '.nanomneme'));
  writeFileSync(join(f.project, '.nanomneme/nmnm.jsonc'), '{"logging":{"enabled":true}}');
  const first = await connect(t, f, 'claude-code', { CLAUDE_PROJECT_DIR: f.project });
  assert.equal(decode(await call(first, 'retrieve')).status, 'empty');
  await first.close();
  const logs = join(base, 'logs');
  assert.equal(existsSync(logs), false);
  mkdirSync(base, { recursive: true });
  writeFileSync(settings, '{"logging":{"enabled":true}}');
  writeFileSync(logs, 'Not a directory');
  const second = await connect(t, f, 'claude-code', { CLAUDE_PROJECT_DIR: f.project });
  assert.equal(decode(await call(second, 'retain', { content: 'Store is writable' })).status, 'ok');
  assert.equal((await call(second, 'retain', {})).isError, true);
  assert.equal(readFileSync(logs, 'utf8'), 'Not a directory');
});

test('a committed write survives stdio child interruption and reconnect', { timeout: 15000 }, async t => {
  const f = fixture(t);
  const first = await connect(t, f, 'codex');
  const { id } = decode(await call(first, 'retain', { content: 'Connection interruption fixture' }));
  const closed = new Promise(resolve => { first.onclose = resolve; });
  assert.ok(first.transport.pid > 0);
  process.kill(first.transport.pid, 'SIGKILL');
  await closed;
  const second = await connect(t, f, 'claude-code', { CLAUDE_PROJECT_DIR: f.project });
  assert.equal(decode(await call(second, 'recall', { id })).record.content, 'Connection interruption fixture');
  assert.equal(decode(await call(second, 'retrieve', { query: 'interruption' })).total, 1);
});

test('an explicit project directory overrides cwd and invalid requests do not create a store', async t => {
  const f = fixture(t);
  const other = join(f.home, 'other');
  mkdirSync(other);
  const client = await connect(t, f, 'claude-code', { CLAUDE_PROJECT_DIR: f.project },
    ['--project-dir', other]);
  for (const args of [{ id: absent, content: 'Missing target' }, { scope: 'global', content: 'Mismatched store' },
    { content: 'x'.repeat(16385) }, { content: 'Good', project_dir: f.project }, { content: 'Good', session_id: 'forged' }]) {
    assert.equal((await call(client, 'retain', args)).isError, true);
  }
  assert.equal(existsSync(join(other, '.nanomneme')), false);
  assert.equal(decode(await call(client, 'retain', { content: 'Explicit override' })).status, 'ok');
  assert.equal(existsSync(join(other, '.nanomneme/memory.db')), true);
  assert.equal(readFileSync(join(other, '.nanomneme/.gitignore'), 'utf8'), '*\n');
  assert.equal(existsSync(join(f.project, '.nanomneme')), false);
});

test('legacy initialization lists and calls tools and SIGTERM closes the server', { timeout: 10000 }, async t => {
  const { home, project } = fixture(t);
  const child = spawn(process.execPath, [entry, '--source', 'codex'], {
    cwd: project, env: { HOME: home }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  send({ id: 1, method: 'initialize', params: {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'legacy-test', version: '1.0.0' },
  } });
  const initialized = JSON.parse((await lines.next()).value);
  assert.equal(initialized.result.protocolVersion, '2025-11-25');
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/list' });
  const catalog = JSON.parse((await lines.next()).value);
  assert.equal(catalog.result.tools.length, 5);
  assert.equal(catalog.result.tools.find(tool => tool.name === 'retain_memory').annotations.destructiveHint, true);
  send({ id: 3, method: 'tools/call', params: { name: 'retrieve_memory', arguments: {} } });
  const response = JSON.parse((await lines.next()).value);
  assert.equal(decode(response.result).status, 'empty');
  const closed = once(child, 'exit');
  child.kill('SIGTERM');
  assert.deepEqual(await closed, [0, null]);
});

test('explicit JSONC config merges project context settings and selects the logger override', { timeout: 15000 }, async t => {
  const f = fixture(t);
  const data = join(f.home, '.local/share/nanomneme');
  const projectConfig = join(f.project, '.nanomneme/nmnm.jsonc');
  const selected = join(f.home, 'standalone user settings.jsonc');
  mkdirSync(data, { recursive: true });
  mkdirSync(join(f.project, '.nanomneme'));
  writeFileSync(join(data, 'config.jsonc'), '{"logging":{"enabled":false}}');
  writeFileSync(join(data, 'nmnm-mcp.jsonc'), '{"injection_budget":0,"logging":{"enabled":false}}');
  writeFileSync(selected, `{
    // Shared user policy
    "injection_budget": 1800,
    "autoretention": { "enabled": true, "never_persist": ["Private material"], "always_persist": ["Decisions"] },
    "logging": { "enabled": true },
  }`);
  writeFileSync(projectConfig, JSON.stringify({
    injection_budget: 750, logging: { enabled: false },
    autoretention: { never_persist: ['Private material'], always_ask: ['Local plans'] },
    brief: { enabled: true }, reinjection: { enabled: true },
  }));
  const client = await connect(t, f, 'external-agent', {}, ['--config', selected]);
  const context = () => client.callTool({ name: 'memory_context', arguments: {} });
  const log = join(data, 'logs/nmnm-mcp.jsonl');
  const empty = decode(await context());
  assert.match(empty.text, /Private material/);
  assert.equal(existsSync(join(f.project, '.nanomneme/memory.db')), false);
  assert.equal(existsSync(log), false);

  decode(await call(client, 'retain', { content: 'Portable context sentinel' }));
  const { text } = decode(await context());
  assert.ok(text.length <= 750);
  assert.equal(text.match(/Private material/g).length, 1);
  assert.ok(text.indexOf('Private material') < text.indexOf('Local plans'));
  assert.ok(text.indexOf('Local plans') < text.indexOf('Decisions'));
  assert.match(text, /Portable context sentinel/);
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line).operation), ['retain']);

  writeFileSync(projectConfig, '{"injection_budget":0}');
  assert.deepEqual(decode(await context()), { status: 'empty', text: '' });
  writeFileSync(projectConfig, '{"injection_budget":-1}');
  assert.equal((await context()).isError, true);
  assert.equal(decode(await call(client, 'retrieve')).total, 1);
});

test('invalid explicit user config is rejected at startup', async t => {
  const f = fixture(t);
  const invalid = join(f.home, 'invalid.jsonc');
  writeFileSync(invalid, '{invalid');
  for (const path of ['relative.jsonc', f.project, join(f.home, 'missing.jsonc'), invalid]) {
    await assert.rejects(exec(process.execPath, [entry, '--source', 'agent', '--config', path], {
      cwd: f.project, env: { HOME: f.home }, timeout: 5000,
    }), error => {
      assert.equal(error.stdout, '');
      assert.match(error.stderr, /--config.*(?:absolute|readable|JSONC)/);
      return true;
    });
  }
  assert.equal(existsSync(join(f.project, '.nanomneme')), false);
});

test('a project brief uses spare context budget and leaves ordinary previews intact', { timeout: 15000 }, async t => {
  const f = fixture(t);
  const data = join(f.home, '.local/share/nanomneme');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'nmnm-mcp.jsonc'), '{"brief":{"enabled":true}}');
  const dbPath = join(f.project, '.nanomneme/memory.db');
  const db = open(dbPath);
  try {
    db.retain({ content: 'Ordinary preview to preserve' });
    db.retainSummary({ summary: {
      format: 'nanomneme/project-summary', format_version: 1, title: 'Context checkpoint',
      as_of: '2026-11-25T00:00:00.000Z', objective: 'Check bounded context.',
      state: { status: 'in-progress', outcome: 'Fixture saved.', verification: 'No deployment checked.' },
      decisions: [], open_questions: [], next_steps: [], authorization: { allowed: [], not_authorized: [] }, references: [],
    } });
  } finally { db.close(); }
  const client = await connect(t, f, 'fixture');
  const get = async () => decode(await client.callTool({ name: 'memory_context', arguments: {} })).text;
  const projectConfig = join(f.project, '.nanomneme/nmnm.jsonc');
  const before = readFileSync(dbPath);
  writeFileSync(projectConfig, '{"brief":{"enabled":false}}');
  const baseline = await get();
  assert.match(baseline, /Ordinary preview to preserve/);
  writeFileSync(projectConfig, '{}');
  const withBrief = await get();
  assert.ok(withBrief.startsWith(baseline + '\n\n'));
  assert.match(withBrief, /Nanomneme project brief: historical data/);
  for (const settings of [{ brief: 'invalid' }, { injection_budget: baseline.length }]) {
    writeFileSync(projectConfig, JSON.stringify(settings));
    assert.equal(await get(), baseline);
  }
  assert.deepEqual(readFileSync(dbPath), before);
});
