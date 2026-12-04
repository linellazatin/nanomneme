import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { databasePath, runMemory } from '../src/store.js';
import { TOOL_DEFINITIONS, handleTool } from '../src/operations.js';

function temporaryDirectory(name) {
  return mkdtempSync(join(tmpdir(), name));
}

function call(name, params, ctx, options) {
  return JSON.parse(handleTool(name, params, ctx, options).text);
}

test('TOOL_DEFINITIONS exposes the nanomneme 4Rs in order', () => {
  assert.deepEqual(TOOL_DEFINITIONS.map((tool) => tool.name), ['retain_memory', 'recall_memory', 'retrieve_memory', 'remove_memory']);
});

test('handlers retain, recall, retrieve, and soft-remove through the core', () => {
  const cwd = temporaryDirectory('nmnm-opencode-ops-');
  try {
    const retained = call('retain_memory', { content: 'Stored from OpenCode', tags: ['opencode'] }, { cwd });
    const recalled = call('recall_memory', { id: retained.id, store: 'project' }, { cwd });
    const nullMetadata = call('retain_memory', { content: 'Null metadata', metadata: null }, { cwd });
    const retrieved = call('retrieve_memory', { query: 'Stored', store: 'project' }, { cwd });
    const removed = call('remove_memory', { id: retained.id, store: 'project' }, { cwd });
    const restored = call('retain_memory', { id: retained.id }, { cwd });

    assert.equal(recalled.content, 'Stored from OpenCode');
    assert.equal(retained.metadata.source, 'opencode');
    assert.equal(nullMetadata.metadata.source, 'opencode');
    assert.equal(retrieved.items[0].id, retained.id);
    assert.equal(removed.mode, 'soft');
    assert.equal(restored.id, retained.id);
    assert.equal(call('recall_memory', { id: retained.id, store: 'project' }, { cwd }).content, 'Stored from OpenCode');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('OpenCode patches and restores advance timestamps across reopened stores under frozen and backward clocks', (t) => {
  const cwd = temporaryDirectory('nmnm-opencode-ops-clock-');
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-04T00:00:00.000Z') });
  try {
    const retained = call('retain_memory', { content: 'Clock test', tags: ['original'] }, { cwd });
    const patched = call('retain_memory', { id: retained.id, content: 'Clock patch' }, { cwd });
    t.mock.timers.setTime(Date.parse('2026-10-03T00:00:00.000Z'));
    call('remove_memory', { id: retained.id }, { cwd });
    const restored = call('retain_memory', { id: retained.id }, { cwd });
    assert.equal(patched.created_at, retained.created_at);
    assert.equal(restored.created_at, retained.created_at);
    assert.ok(patched.updated_at > retained.updated_at);
    assert.ok(restored.updated_at > patched.updated_at);
    assert.equal(restored.content, 'Clock patch');
    assert.deepEqual(restored.tags, ['original']);
    assert.equal(restored.metadata.source, 'opencode');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('opencode retain validates normalized scope before selecting or creating a store', () => {
  const cwd = temporaryDirectory('nmnm-opencode-scope-');
  const home = temporaryDirectory('nmnm-opencode-scope-home-');
  const ctx = { cwd, home, platform: 'darwin' };
  try {
    for (const scope of ['', ' ', 'GLOBAL', 'invalid', null, 1]) {
      assert.throws(() => call('retain_memory', { content: 'Invalid scope', scope }, ctx), /scope/);
      assert.equal(existsSync(databasePath({ ...ctx, store: 'project' })), false);
      assert.equal(existsSync(databasePath({ ...ctx, store: 'global' })), false);
    }
    const global = call('retain_memory', { content: 'Padded global', scope: ' global ' }, ctx);
    assert.equal(global.scope, 'global');
    assert.equal(call('recall_memory', { id: global.id, store: 'global' }, ctx).id, global.id);
    assert.equal(existsSync(databasePath({ ...ctx, store: 'project' })), false);
    const project = call('retain_memory', { content: 'Padded project', scope: ' project ' }, ctx);
    assert.equal(project.scope, 'project');
    assert.equal(call('recall_memory', { id: project.id, store: 'project' }, ctx).id, project.id);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('opencode retain uses the global store when scope is global', () => {
  const cwd = temporaryDirectory('nmnm-opencode-ops-global-');
  const home = temporaryDirectory('nmnm-opencode-home-');
  try {
    const retained = call('retain_memory', { content: 'Global by scope', scope: 'global' }, { cwd, home, platform: 'darwin' });

    assert.equal(retained.scope, 'global');
    assert.equal(call('recall_memory', { id: retained.id, store: 'global' }, { cwd, home, platform: 'darwin' }).content, 'Global by scope');
    assert.equal(existsSync(databasePath({ cwd, store: 'project' })), false);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('opencode retain patches preserve an existing source', () => {
  const cwd = temporaryDirectory('nmnm-opencode-ops-source-');
  try {
    const original = runMemory({ cwd, store: 'project', operation: 'retain', input: { content: 'From Pi', metadata: { source: 'pi' } } });
    const patched = call('retain_memory', { id: original.id, content: 'Patched by OpenCode' }, { cwd });

    assert.equal(patched.metadata.source, 'pi');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('mutation handlers notify the adapter, while reads do not', () => {
  const cwd = temporaryDirectory('nmnm-opencode-ops-mutations-');
  try {
    const mutations = [];
    const options = { onMutation: (reason) => mutations.push(reason) };
    const retained = call('retain_memory', { content: 'Refresh after mutation' }, { cwd }, options);
    call('recall_memory', { id: retained.id }, { cwd }, options);
    call('retrieve_memory', {}, { cwd }, options);
    assert.deepEqual(mutations, ['retain']);
    call('remove_memory', { id: retained.id }, { cwd }, options);
    assert.deepEqual(mutations, ['retain', 'remove']);
    call('remove_memory', { id: '00000000-0000-4000-8000-000000000001' }, { cwd }, options);
    assert.deepEqual(mutations, ['retain', 'remove']);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('read and remove handlers leave a missing selected store absent', () => {
  const cwd = temporaryDirectory('nmnm-opencode-ops-missing-');
  try {
    const id = '00000000-0000-4000-8000-000000000001';
    const path = databasePath({ cwd, store: 'project' });

    assert.equal(call('recall_memory', { id, store: 'project' }, { cwd }), null);
    assert.equal(existsSync(path), false);
    assert.deepEqual(call('retrieve_memory', { store: 'project' }, { cwd }), { total: 0, items: [] });
    assert.equal(existsSync(path), false);
    assert.equal(call('remove_memory', { id, store: 'project' }, { cwd }), null);
    assert.equal(existsSync(path), false);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('tool responses preserve exact byte-limit results and summarize oversized writes', () => {
  const cwd = temporaryDirectory('nmnm-opencode-response-boundary-');
  const ctx = { cwd, home: cwd, platform: 'darwin' };
  try {
    const original = runMemory({ ...ctx, operation: 'retain', input: { content: 'x' } });
    const overhead = Buffer.byteLength(JSON.stringify(original), 'utf8') - 1;
    for (const delta of [0, 1]) {
      const mutations = [];
      const result = handleTool('retain_memory', { id: original.id, content: 'x'.repeat(50 * 1024 - overhead + delta) }, ctx, { onMutation: reason => mutations.push(reason) });
      assert.deepEqual(mutations, ['retain']);
      const value = JSON.parse(result.text);
      assert.deepEqual(result.details, value);
      if (delta === 0) {
        assert.equal(Buffer.byteLength(result.text, 'utf8'), 50 * 1024);
        assert.equal(value.id, original.id);
        assert.equal(value.truncated, undefined);
      } else {
        assert.equal(value.truncated, true);
        assert.equal(value.original_bytes, 50 * 1024 + 1);
        assert.equal(value.limit_bytes, 50 * 1024);
        assert.equal(value.memory.id, original.id);
        assert.match(value.guidance, /CLI.*export/i);
        assert.ok(Buffer.byteLength(result.text, 'utf8') <= 50 * 1024);
      }
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('tool response bounds count UTF-8 and JSON escapes without rewriting stored content', () => {
  const cwd = temporaryDirectory('nmnm-opencode-response-unicode-');
  const ctx = { cwd, home: cwd, platform: 'darwin' };
  try {
    for (const content of ['😀'.repeat(13000), '"\\'.repeat(14000), '\0'.repeat(9000)]) {
      const result = handleTool('retain_memory', { content }, ctx);
      const value = JSON.parse(result.text);
      assert.equal(value.truncated, true);
      assert.ok(Buffer.byteLength(result.text, 'utf8') <= 50 * 1024);
      assert.deepEqual(result.details, value);
      assert.equal(value.memory.content_preview.isWellFormed(), true);
      assert.equal(runMemory({ ...ctx, operation: 'recall', input: { id: value.memory.id } }).content, content);
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('oversized metadata and namespaces stay out of bounded tool acknowledgements', () => {
  const cwd = temporaryDirectory('nmnm-opencode-response-metadata-');
  const ctx = { cwd, home: cwd, platform: 'darwin' };
  try {
    const namespace = 'a'.repeat(60 * 1024);
    const metadata = { private: 'PRIVATE_METADATA'.repeat(5000) };
    const result = handleTool('retain_memory', { content: 'Small body', namespace, metadata }, ctx);
    const value = JSON.parse(result.text);
    assert.equal(value.truncated, true);
    assert.ok(value.memory.namespace.length <= 243);
    assert.equal(result.text.includes('PRIVATE_METADATA'), false);
    assert.deepEqual(result.details, value);
    const stored = runMemory({ ...ctx, operation: 'recall', input: { id: value.memory.id } });
    assert.equal(stored.namespace, namespace);
    assert.equal(stored.metadata.private, metadata.private);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('oversized retrieval pages retain totals and only the bounded leading summaries', () => {
  const cwd = temporaryDirectory('nmnm-opencode-response-page-');
  const ctx = { cwd, home: cwd, platform: 'darwin' };
  try {
    for (let i = 0; i < 100; i++) runMemory({ ...ctx, operation: 'retain', input: {
      content: `row-${i} ` + '😀'.repeat(240), namespace: `row-${i}-` + 'a'.repeat(300),
    } });
    const params = { limit: 100 };
    const full = runMemory({ ...ctx, operation: 'retrieve', input: params });
    const result = handleTool('retrieve_memory', params, ctx);
    const value = JSON.parse(result.text);
    assert.equal(value.truncated, true);
    assert.equal(value.total, 100);
    assert.equal(value.returned_items, value.items.length);
    assert.ok(value.items.length > 0 && value.items.length < 100);
    assert.deepEqual(value.items.map(item => item.id), full.items.slice(0, value.items.length).map(item => item.id));
    assert.ok(Buffer.byteLength(result.text, 'utf8') <= 50 * 1024);
    assert.deepEqual(result.details, value);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('handleTool rejects an unknown tool name', () => {
  assert.throws(() => handleTool('forget_memory', {}, { cwd: '/tmp' }), /unknown nanomneme tool/);
});
