import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Type } from 'typebox';
import { Check } from 'typebox/value';
import { convertTools } from '@earendil-works/pi-ai/api/google-shared';
import { MAX_TOOL_RESULT_BYTES } from '../src/response.js';
import { createPiLogger } from './logger-helper.js';
import { registerPiMemory } from '../src/session.js';
import { databasePath, runMemory } from '../src/store.js';
import { registerPiTools } from '../src/tools.js';

function temporaryDirectory(name) {
  return mkdtempSync(join(tmpdir(), name));
}

function registeredTools(options = {}) {
  const tools = [];
  registerPiTools({ registerTool: (tool) => tools.push(tool) }, Type, {
    logger: createPiLogger({ sink: () => true }),
    ...options,
  });
  return new Map(tools.map((tool) => [tool.name, tool]));
}

async function executeRaw(tool, params, cwd, { trusted = true } = {}) {
  return tool.execute('call', params, undefined, undefined, {
    cwd,
    isProjectTrusted: () => trusted,
  });
}

async function execute(tool, params, cwd, options) {
  const output = await executeRaw(tool, params, cwd, options);
  return JSON.parse(output.content[0].text);
}

test('registerPiTools exposes the nanomneme 4Rs', () => {
  const tools = registeredTools();
  assert.deepEqual([...tools.keys()], ['retain_memory', 'recall_memory', 'retrieve_memory', 'remove_memory']);
  assert.equal(Object.hasOwn(tools.get('retain_memory').parameters.properties, 'store'), false);
});

test('Pi tool annotations distinguish local reads, creation/patching, and soft removal', () => {
  const tools = registeredTools();
  for (const [name, readOnlyHint, destructiveHint, idempotentHint] of [
    ['retain_memory', false, true, false], ['recall_memory', true, false, true],
    ['retrieve_memory', true, false, true], ['remove_memory', false, true, true],
  ]) assert.deepEqual(tools.get(name).annotations, { readOnlyHint, destructiveHint, idempotentHint, openWorldHint: false });
});

test('Pi output schemas cover structured CRUD, missing records, and bounded summaries', async () => {
  const cwd = temporaryDirectory('nmnm-pi-output-schema-');
  try {
    const tools = registeredTools();
    const call = async (name, params) => {
      const tool = tools.get(name);
      assert.ok(tool.outputSchema, `${name} must declare its script result`);
      const result = await executeRaw(tool, params, cwd);
      assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
      assert.equal(Check(tool.outputSchema, result.structuredContent), true, `${name}: ${JSON.stringify(result.structuredContent).slice(0, 500)}`);
      assert.ok(Buffer.byteLength(JSON.stringify(result.structuredContent)) <= MAX_TOOL_RESULT_BYTES);
      return result.structuredContent;
    };
    const missing = '00000000-0000-4000-8000-000000000001';
    assert.equal(await call('recall_memory', { id: missing }), null);
    assert.equal(await call('remove_memory', { id: missing }), null);
    assert.deepEqual(await call('retrieve_memory', {}), { total: 0, items: [] });
    const record = await call('retain_memory', { content: 'Structured memory' });
    assert.equal((await call('recall_memory', { id: record.id })).content, record.content);
    assert.equal((await call('retrieve_memory', {})).total, 1);
    assert.equal((await call('remove_memory', { id: record.id })).mode, 'soft');
    assert.equal(await call('recall_memory', { id: record.id }), null);
    const large = await call('retain_memory', { content: '界'.repeat(MAX_TOOL_RESULT_BYTES) });
    assert.equal(large.truncated, true);
    assert.equal((await call('recall_memory', { id: large.memory.id })).truncated, true);
    const page = await call('retrieve_memory', {});
    assert.equal(page.truncated, true);
    assert.equal(page.total, 1);
    assert.equal(page.returned_items, page.items.length);
    for (const tool of tools.values()) {
      assert.equal(Check(tool.outputSchema, 'JSON string'), false);
      assert.equal(Check(tool.outputSchema, { truncated: true }), false);
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('Pi retrieval output schema accepts transient BM25 scores only on retrieved items', async () => {
  const cwd = temporaryDirectory('nmnm-pi-search-output-schema-');
  try {
    const tools = registeredTools();
    const record = await execute(tools.get('retain_memory'), { content: 'Searchable schema sentinel' }, cwd);
    const retrieval = tools.get('retrieve_memory');
    const result = await executeRaw(retrieval, { query: 'searchable' }, cwd);
    assert.equal(result.structuredContent.total, 1);
    assert.ok(result.structuredContent.items[0].score < 0);
    assert.equal(Check(retrieval.outputSchema, result.structuredContent), true);
    assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
    const ordinary = await executeRaw(retrieval, {}, cwd);
    assert.equal(Object.hasOwn(ordinary.structuredContent.items[0], 'score'), false);
    assert.equal(Check(retrieval.outputSchema, ordinary.structuredContent), true);
    assert.equal(Check(retrieval.outputSchema, { total: 1, items: [{ ...record, score: 'not a number' }] }), false);
    for (const name of ['retain_memory', 'recall_memory']) {
      assert.equal(Check(tools.get(name).outputSchema, { ...record, score: -0.000001 }), false);
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('Pi retain schema exposes canonical inputs and create/patch guidance', () => {
  const tool = registeredTools().get('retain_memory');
  const schema = tool.parameters;
  const converted = convertTools([tool])[0].functionDeclarations[0];
  const id = '12345678-1234-4234-8234-123456789abc';
  for (const value of [{ content: 'A fact' }, { id }, ...['note', 'decision', 'preference', 'fact', 'instruction'].map(kind => ({ content: 'A fact', kind })),
    { content: 'A fact', scope: 'global', namespace: 'my-project', tags: ['sqlite', 'node-22'], importance: 0, confidence: 1, expires_at: '2030-01-01T00:00:00.000Z' }]) {
    assert.equal(Check(schema, value), true, JSON.stringify(value));
    assert.equal(Check(converted.parametersJsonSchema, value), true, `converted: ${JSON.stringify(value)}`);
  }
  for (const value of [{ kind: 'rule' }, { scope: 'local' }, { content: '' }, { id: 'made-up' },
    { namespace: 'My Project' }, { tags: ['Uppercase'] }, { tags: ['two_words'] },
    { expires_at: '2030-01-01' }, { expires_at: '2030-01-01T00:00:00Z' },
    ...['importance', 'confidence'].flatMap(field => [-0.01, 1.01].map(value => ({ [field]: value })))]) {
    assert.equal(Check(schema, value), false, JSON.stringify(value));
    assert.equal(Check(converted.parametersJsonSchema, value), false, `converted: ${JSON.stringify(value)}`);
  }
  assert.match(tool.description, /omit id/i);
  assert.match(tool.description, /existing/i);
  assert.match(tool.description, /optional/i);
  for (const [name, field] of Object.entries(schema.properties)) assert.ok(field.description, name);
  assert.match(schema.properties.content.description, /non-whitespace/i);
  assert.match(schema.properties.scope.description, /project.*default/i);
  assert.match(schema.properties.id.description, /same scope/i);
  assert.match(schema.properties.metadata.description, /replace/i);
  assert.match(schema.properties.tags.description, /replace/i);
  assert.match(schema.properties.expires_at.description, /calendar/i);
  // Hosts may emit equivalent const or single-value enum constraints for Google.
  assert.deepEqual(Object.keys(converted.parametersJsonSchema.properties), Object.keys(schema.properties));
  assert.equal(converted.description, tool.description);
});

test('Pi tool schemas describe metadata and score filters through provider conversion', () => {
  const tools = registeredTools();
  const retain = tools.get('retain_memory').parameters;
  const retrieve = tools.get('retrieve_memory').parameters;
  for (const metadata of [null, {}, { nested: [null, true, { value: 1 }], source: 42 }]) {
    assert.equal(Check(retain, { content: 'Metadata', metadata }), true);
  }
  for (const metadata of [[], 'text', 1, false]) assert.equal(Check(retain, { metadata }), false);
  for (const field of ['importance', 'confidence']) {
    for (const value of [null, 0, 1, { gt: 0, lte: 1 }, { gte: 0.5 }, { lt: 1 }]) {
      assert.equal(Check(retrieve, { [field]: value }), true);
    }
    for (const value of [{}, { eq: 0.5 }, { gt: -1 }, { lte: 2 }, [], '0.5', -1, 2]) {
      assert.equal(Check(retrieve, { [field]: value }), false);
    }
  }
  const converted = convertTools([...tools.values()])[0].functionDeclarations;
  for (const tool of converted) {
    for (const schema of Object.values(tool.parametersJsonSchema.properties)) {
      assert.ok(schema.type || schema.anyOf, `${tool.name} has an untyped parameter`);
    }
  }
  const metadata = converted[0].parametersJsonSchema.properties.metadata;
  assert.ok(metadata.anyOf.some(schema => schema.type === 'object' && schema.additionalProperties === true));
});

test('Pi retain normalizes scope before routing and trust checks, rejecting invalid scope before creation', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-scope-');
  const previousHome = process.env.HOME;
  process.env.HOME = cwd;
  try {
    const tools = registeredTools();
    const retain = tools.get('retain_memory');
    const global = await execute(retain, { content: 'Padded global', scope: ' global ' }, cwd, { trusted: false });
    assert.equal(global.scope, 'global');
    assert.equal((await execute(tools.get('recall_memory'), { id: global.id, store: 'global' }, cwd, { trusted: false })).id, global.id);
    assert.equal(existsSync(databasePath({ cwd })), false);
    await assert.rejects(execute(retain, { content: 'Untrusted project', scope: ' project ' }, cwd, { trusted: false }), /trusted project/);
    for (const scope of ['', ' ', 'GLOBAL', 'invalid', null, 1]) {
      await assert.rejects(execute(retain, { content: 'Invalid scope', scope }, cwd), /scope/);
    }
    assert.equal(existsSync(databasePath({ cwd })), false);
    const project = await execute(retain, { content: 'Padded project', scope: ' project ' }, cwd);
    assert.equal(project.scope, 'project');
  } finally {
    process.env.HOME = previousHome;
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi invalid retain scope emits one error outcome without a mutation or store creation', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-invalid-scope-');
  try {
    const records = [];
    const mutations = [];
    const tools = registeredTools({ logger: createPiLogger({ enabled: true, sink: record => records.push(record) }), onMutation: reason => mutations.push(reason) });
    await assert.rejects(execute(tools.get('retain_memory'), { content: 'Invalid scope', scope: 'invalid' }, cwd), /scope/);
    assert.equal(records.length, 1);
    assert.equal(records[0].status, 'failed');
    assert.deepEqual(mutations, []);
    assert.equal(existsSync(databasePath({ cwd })), false);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi tools retain, recall, retrieve, and soft-remove through the core', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-');
  try {
    const tools = registeredTools();
    const remove = tools.get('remove_memory');
    assert.deepEqual(Object.keys(remove.parameters.properties), ['id', 'store']);

    const retained = await execute(tools.get('retain_memory'), { content: 'Stored from Pi', tags: ['pi'] }, cwd);
    const recalled = await execute(tools.get('recall_memory'), { id: retained.id, store: 'project' }, cwd);
    const nullMetadata = await execute(tools.get('retain_memory'), { content: 'Null metadata', metadata: null }, cwd);
    const retrieved = await execute(tools.get('retrieve_memory'), { query: 'Stored', store: 'project' }, cwd);
    const removed = await execute(remove, { id: retained.id, store: 'project' }, cwd);
    const restored = await execute(tools.get('retain_memory'), { id: retained.id }, cwd);

    assert.equal(recalled.content, 'Stored from Pi');
    assert.equal(retained.metadata.source, 'pi');
    assert.equal(nullMetadata.metadata.source, 'pi');
    assert.equal(retrieved.items[0].id, retained.id);
    assert.equal(removed.mode, 'soft');
    assert.equal(restored.id, retained.id);
    assert.equal((await execute(tools.get('recall_memory'), { id: retained.id, store: 'project' }, cwd)).content, 'Stored from Pi');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi tools preserve hardened Unicode search and reject invalid input without mutations', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-hardening-');
  try {
    const mutations = [];
    const tools = registeredTools({ onMutation: reason => mutations.push(reason) });
    const retained = await execute(tools.get('retain_memory'), { content: '東京 alpha beta 😀' }, cwd);
    for (const query of ['東京', '東*', 'alpha AND beta', 'NEAR(alpha beta, 0)']) {
      assert.deepEqual((await execute(tools.get('retrieve_memory'), { query }, cwd)).items.map(item => item.id), [retained.id]);
    }
    assert.equal((await execute(tools.get('retrieve_memory'), { query: '!!!' }, cwd)).total, 0);
    for (const content of ['bad\ud800', 'bad\udc00']) {
      await assert.rejects(execute(tools.get('retain_memory'), { id: retained.id, content }, cwd), /well-formed Unicode/);
    }
    for (const operator of ['constructor', 'toString', '__proto__']) {
      await assert.rejects(execute(tools.get('retrieve_memory'), { importance: { [operator]: 0.5 } }, cwd), /unsupported operator/);
    }
    assert.equal((await execute(tools.get('recall_memory'), { id: retained.id }, cwd)).content, retained.content);
    assert.deepEqual(mutations, ['retain']);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi first retain creates private complete storage without initialization artifacts', { skip: process.platform === 'win32' }, async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-private-');
  try {
    const tools = registeredTools();
    const retained = await execute(tools.get('retain_memory'), { content: 'Private Pi store' }, cwd);
    assert.equal(statSync(databasePath({ cwd })).mode & 0o777, 0o600);
    assert.equal(statSync(join(cwd, '.nanomneme')).mode & 0o777, 0o700);
    assert.deepEqual(readdirSync(join(cwd, '.nanomneme')).sort(), ['.gitignore', 'memory.db']);
    assert.equal((await execute(tools.get('recall_memory'), { id: retained.id }, cwd)).id, retained.id);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi patches and soft removal advance timestamps across reopened stores under frozen clocks', async (t) => {
  const cwd = temporaryDirectory('nmnm-pi-tools-clock-');
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-04T00:00:00.000Z') });
  try {
    const tools = registeredTools();
    const retained = await execute(tools.get('retain_memory'), { content: 'Clock test', tags: ['original'] }, cwd);
    const patched = await execute(tools.get('retain_memory'), { id: retained.id, content: 'Clock patch' }, cwd);
    t.mock.timers.setTime(Date.parse('2026-10-03T00:00:00.000Z'));
    await execute(tools.get('remove_memory'), { id: retained.id }, cwd);
    const restored = await execute(tools.get('retain_memory'), { id: retained.id }, cwd);
    assert.equal(patched.created_at, retained.created_at);
    assert.equal(restored.created_at, retained.created_at);
    assert.ok(patched.updated_at > retained.updated_at);
    assert.ok(restored.updated_at > patched.updated_at);
    assert.equal(restored.content, 'Clock patch');
    assert.deepEqual(restored.tags, ['original']);
    assert.equal(restored.metadata.source, 'pi');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi retain uses the global store when scope is global', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-global-');
  const home = process.env.HOME;
  process.env.HOME = cwd;
  try {
    const tools = registeredTools();
    const retained = await execute(tools.get('retain_memory'), { content: 'Global by scope', scope: 'global' }, cwd);

    assert.equal(retained.scope, 'global');
    assert.equal((await execute(tools.get('recall_memory'), { id: retained.id, store: 'global' }, cwd)).content, 'Global by scope');
    assert.equal(existsSync(databasePath({ cwd, store: 'project' })), false);
  } finally {
    process.env.HOME = home;
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi retain patches preserve an existing source', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-source-');
  try {
    const tools = registeredTools();
    const original = runMemory({ cwd, store: 'project', operation: 'retain', input: { content: 'From Claude', metadata: { source: 'claude-code' } } });
    const patched = await execute(tools.get('retain_memory'), { id: original.id, content: 'Patched by Pi' }, cwd);

    assert.equal(patched.metadata.source, 'claude-code');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi mutation tools notify the adapter, while reads do not', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-mutations-');
  try {
    const mutations = [];
    const tools = registeredTools({ onMutation: (reason) => mutations.push(reason) });
    const retained = await execute(tools.get('retain_memory'), { content: 'Refresh after mutation' }, cwd);
    await execute(tools.get('recall_memory'), { id: retained.id }, cwd);
    await execute(tools.get('retrieve_memory'), {}, cwd);
    assert.deepEqual(mutations, ['retain']);
    await execute(tools.get('remove_memory'), { id: retained.id }, cwd);
    assert.deepEqual(mutations, ['retain', 'remove']);
    await execute(tools.get('remove_memory'), { id: '00000000-0000-4000-8000-000000000001' }, cwd);
    assert.deepEqual(mutations, ['retain', 'remove']);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('session and tools share one lazy logger without session records; fresh registration applies settings', async () => {
  const cwd = temporaryDirectory('nmnm-pi-shared-project-');
  const home = temporaryDirectory('nmnm-pi-shared-home-');
  const agentDir = join(home, 'pi-agent');
  const file = join(home, '.local', 'share', 'nanomneme', 'logs', 'nmnm-pi.jsonl');
  const ctx = { cwd, isProjectTrusted: () => true, ui: { notify: () => {} } };
  const register = () => {
    const tools = new Map();
    const events = new Map();
    const commands = new Map();
    const pi = {
      registerTool: (tool) => tools.set(tool.name, tool),
      registerCommand: (name, command) => commands.set(name, command),
      on: (name, handler) => events.set(name, handler),
    };
    const memory = registerPiMemory(pi, { home, agentDir });
    registerPiTools(pi, Type, { logger: memory.logger, onMutation: memory.refresh });
    return { tools, events, commands };
  };
  try {
    mkdirSync(agentDir);
    writeFileSync(join(agentDir, 'nmnm.jsonc'), '{ "logging": { "enabled": true } }');
    const first = register();
    first.events.get('session_start')({}, ctx);
    await first.commands.get('memory').handler('status', ctx);
    assert.equal(existsSync(file), false);
    const retained = await execute(first.tools.get('retain_memory'), { content: 'One model tool outcome' }, cwd);
    assert.equal(retained.content, 'One model tool outcome');
    assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 1);

    writeFileSync(join(agentDir, 'nmnm.jsonc'), '{ "logging": { "enabled": false } }');
    const reloaded = register();
    reloaded.events.get('session_start')({}, ctx);
    assert.equal((await execute(reloaded.tools.get('retain_memory'), { content: 'No diagnostic after reload' }, cwd)).content, 'No diagnostic after reload');
    assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 1);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('registered Pi tools require global opt-in before writing diagnostics', async () => {
  const cwd = temporaryDirectory('nmnm-pi-opt-in-project-');
  const home = temporaryDirectory('nmnm-pi-opt-in-home-');
  const agentDir = join(home, 'pi-agent');
  const file = join(home, '.local', 'share', 'nanomneme', 'logs', 'nmnm-pi.jsonl');
  try {
    mkdirSync(agentDir);
    const disabled = registeredTools({ logger: createPiLogger({ home, agentDir }) });
    const first = await execute(disabled.get('retain_memory'), { content: 'No logging without opt-in' }, cwd);
    assert.equal(first.content, 'No logging without opt-in');
    assert.equal(existsSync(file), false);

    writeFileSync(join(agentDir, 'nmnm.jsonc'), '{ "logging": { "enabled": true } }\n');
    const enabled = registeredTools({ logger: createPiLogger({ home, agentDir }) });
    const second = await execute(enabled.get('retain_memory'), { content: 'Opted-in private content' }, cwd);
    assert.equal(second.content, 'Opted-in private content');
    const row = JSON.parse(readFileSync(file, 'utf8').trim());
    assert.deepEqual([row.operation, row.status, row.event], ['retain', 'ok', 'memory.retained']);
    assert.equal(JSON.stringify(row).includes(second.id), false);
    assert.equal(JSON.stringify(row).includes('Opted-in private content'), false);

    writeFileSync(join(agentDir, 'nmnm.jsonc'), '{ "logging": { "enabled": 1 } }\n');
    const invalid = registeredTools({ logger: createPiLogger({ home, agentDir }) });
    assert.equal((await execute(invalid.get('retain_memory'), { content: 'Invalid config still retains' }, cwd)).content, 'Invalid config still retains');
    assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 1);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('Pi tools emit privacy-bounded outcomes for the 4Rs', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-logs-');
  const records = [];
  const logger = createPiLogger({
    enabled: true,
    sink: (record) => records.push(record),
    now: () => new Date('2026-09-27T04:30:00.000Z'),
  });
  const ctx = {
    cwd,
    isProjectTrusted: () => true,
    sessionManager: { getSessionId: () => 'host-session-7' },
  };
  try {
    const tools = registeredTools({ logger });
    const retained = JSON.parse((await tools.get('retain_memory').execute('call', {
      content: 'private template memory',
      tags: ['private'],
    }, undefined, undefined, ctx)).content[0].text);
    await tools.get('recall_memory').execute('call', { id: retained.id }, undefined, undefined, ctx);
    await tools.get('retrieve_memory').execute('call', { query: 'private template' }, undefined, undefined, ctx);
    await tools.get('remove_memory').execute('call', { id: retained.id }, undefined, undefined, ctx);
    await tools.get('recall_memory').execute('call', { id: retained.id }, undefined, undefined, ctx);

    assert.deepEqual(records.map((record) => [record.operation, record.status, record.event]), [
      ['retain', 'ok', 'memory.retained'],
      ['recall', 'ok', 'memory.recalled'],
      ['retrieve', 'ok', 'memory.retrieved'],
      ['remove', 'ok', 'memory.removed'],
      ['recall', 'not_found', 'memory.recall_not_found'],
    ]);
    assert.deepEqual(records.map((record) => record.context.session_id), [
      'host-session-7', 'host-session-7', 'host-session-7', 'host-session-7', 'host-session-7',
    ]);
    assert.equal(JSON.stringify(records).includes('private template memory'), false);
    assert.equal(JSON.stringify(records).includes('private template'), false);
    assert.equal(JSON.stringify(records).includes(retained.id), false);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi project tools log blocked outcomes', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-blocked-logs-');
  const records = [];
  const logger = createPiLogger({ enabled: true, sink: (record) => records.push(record) });
  const ctx = {
    cwd,
    isProjectTrusted: () => false,
    sessionManager: { getSessionId: () => 'host-session-8' },
  };
  try {
    const tools = registeredTools({ logger });
    await assert.rejects(tools.get('retain_memory').execute('call', { content: 'blocked' }, undefined, undefined, ctx));
    await assert.rejects(tools.get('recall_memory').execute('call', { id: '00000000-0000-4000-8000-000000000001' }, undefined, undefined, ctx));
    await assert.rejects(tools.get('retrieve_memory').execute('call', {}, undefined, undefined, ctx));
    await assert.rejects(tools.get('remove_memory').execute('call', { id: '00000000-0000-4000-8000-000000000001' }, undefined, undefined, ctx));

    assert.deepEqual(records.map((record) => [record.operation, record.status, record.event, record.context.session_id]), [
      ['retain', 'blocked', 'memory.retain_blocked', 'host-session-8'],
      ['recall', 'blocked', 'memory.recall_blocked', 'host-session-8'],
      ['retrieve', 'blocked', 'memory.retrieve_blocked', 'host-session-8'],
      ['remove', 'blocked', 'memory.remove_blocked', 'host-session-8'],
    ]);
    assert.deepEqual(records.map((record) => [record.duration_ms, record.error]), [
      [null, null], [null, null], [null, null], [null, null],
    ]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi tools log core failure details without changing the thrown error', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-failed-logs-');
  const records = [];
  const logger = createPiLogger({ enabled: true, sink: (record) => records.push(record) });
  const ctx = {
    cwd,
    isProjectTrusted: () => true,
    sessionManager: { getSessionId: () => 'host-session-9' },
  };
  try {
    const tools = registeredTools({ logger });
    await assert.rejects(
      tools.get('retain_memory').execute('call', { content: '' }, undefined, undefined, ctx),
      /content must be a non-empty string/i,
    );

    assert.deepEqual(records.map((record) => ({
      operation: record.operation,
      status: record.status,
      event: record.event,
      context: record.context,
      duration_ms: typeof record.duration_ms,
      error: record.error,
    })), [{
      operation: 'retain',
      status: 'failed',
      event: 'memory.retain_failed',
      context: { session_id: 'host-session-9' },
      duration_ms: 'number',
      error: {
        kind: 'validation',
        code: 'retain_failed',
        message: 'content must be a non-empty string',
        retryable: false,
        cause_kind: 'TypeError',
      },
    }]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('a throwing diagnostic sink does not change successful or failed tool operations', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-sink-failure-');
  const logger = createPiLogger({ enabled: true, sink: () => { throw new Error('private sink failure'); } });
  const tools = registeredTools({ logger });
  const ctx = { cwd, isProjectTrusted: () => true };
  try {
    const retained = JSON.parse((await tools.get('retain_memory').execute('call', {
      content: 'Sink failure must not block retention',
    }, undefined, undefined, ctx)).content[0].text);
    const recalled = await tools.get('recall_memory').execute('call', { id: retained.id }, undefined, undefined, ctx);
    assert.equal(JSON.parse(recalled.content[0].text).id, retained.id);
    await assert.rejects(
      tools.get('retain_memory').execute('call', { content: '' }, undefined, undefined, ctx),
      /content must be a non-empty string/i,
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi tools return bounded valid JSON for oversized memory results', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-bounded-');
  try {
    const tools = registeredTools();
    const content = 'large memory '.repeat(5000);
    const retained = await executeRaw(tools.get('retain_memory'), { content }, cwd);
    const retainedResult = JSON.parse(retained.content[0].text);
    assert.equal(retainedResult.truncated, true);
    assert.ok(Buffer.byteLength(retained.content[0].text, 'utf8') <= MAX_TOOL_RESULT_BYTES);
    assert.equal(Object.hasOwn(retained.details, 'result'), false);

    const id = retainedResult.memory.id;
    for (const output of [
      await executeRaw(tools.get('recall_memory'), { id }, cwd),
      await executeRaw(tools.get('retrieve_memory'), {}, cwd),
    ]) {
      assert.equal(JSON.parse(output.content[0].text).truncated, true);
      assert.ok(Buffer.byteLength(output.content[0].text, 'utf8') <= MAX_TOOL_RESULT_BYTES);
      assert.equal(Object.hasOwn(output.details, 'result'), false);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi project tools reject untrusted or missing trust contexts while global tools remain available', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-untrusted-');
  const previousHome = process.env.HOME;
  process.env.HOME = cwd;
  try {
    const tools = registeredTools();
    const id = '00000000-0000-4000-8000-000000000001';
    const denied = { trusted: false };

    await assert.rejects(execute(tools.get('retain_memory'), { content: 'blocked' }, cwd, denied), /trusted project.*global/i);
    await assert.rejects(execute(tools.get('recall_memory'), { id }, cwd, denied), /trusted project.*global/i);
    await assert.rejects(execute(tools.get('retrieve_memory'), {}, cwd, denied), /trusted project.*global/i);
    await assert.rejects(execute(tools.get('remove_memory'), { id }, cwd, denied), /trusted project.*global/i);
    await assert.rejects(
      tools.get('retrieve_memory').execute('call', {}, undefined, undefined, { cwd }),
      /trusted project.*global/i,
    );

    const retained = await execute(tools.get('retain_memory'), { content: 'Allowed global memory', scope: 'global' }, cwd, denied);
    assert.equal((await execute(tools.get('recall_memory'), { id: retained.id, store: 'global' }, cwd, denied)).content, 'Allowed global memory');
    assert.equal((await execute(tools.get('retrieve_memory'), { store: 'global' }, cwd, denied)).total, 1);
    assert.equal((await execute(tools.get('remove_memory'), { id: retained.id, store: 'global' }, cwd, denied)).mode, 'soft');
  } finally {
    process.env.HOME = previousHome;
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi project tools reject a throwing trust probe with the standard explanation', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-throwing-trust-');
  try {
    const tools = registeredTools();
    const ctx = {
      cwd,
      isProjectTrusted: () => { throw new Error('trust unavailable'); },
    };
    await assert.rejects(
      tools.get('retain_memory').execute('call', { content: 'blocked' }, undefined, undefined, ctx),
      /trusted project.*global/i,
    );
    await assert.rejects(
      tools.get('recall_memory').execute('call', { id: '00000000-0000-4000-8000-000000000001', store: 'project' }, undefined, undefined, ctx),
      /trusted project.*global/i,
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Pi read and remove tools leave a missing selected store absent', async () => {
  const cwd = temporaryDirectory('nmnm-pi-tools-missing-');
  try {
    const tools = registeredTools();
    const id = '00000000-0000-4000-8000-000000000001';
    const path = databasePath({ cwd, store: 'project' });

    assert.equal(await execute(tools.get('recall_memory'), { id, store: 'project' }, cwd), null);
    assert.equal(existsSync(path), false);
    assert.deepEqual(await execute(tools.get('retrieve_memory'), { store: 'project' }, cwd), { total: 0, items: [] });
    assert.equal(existsSync(path), false);
    assert.equal(await execute(tools.get('remove_memory'), { id, store: 'project' }, cwd), null);
    assert.equal(existsSync(path), false);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
