import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runBridge, storeContext } from '../src/bridge-client.js';
import { createMemoryLogger } from '../../../shared/logger/index.js';

// Bun-safe tests: SQLite access stays in child Node processes.
function temporaryDirectory(name) {
  return mkdtempSync(join(tmpdir(), name));
}

function recordingLogger(records) {
  return createMemoryLogger({ service: { namespace: 'openlines', name: 'nanomneme', component: 'nmnm-opencode', version: 'test' } }, { resolveEnabled: () => true, sink: r => records.push(r) });
}

test('large bridge writes acknowledge success once and keep full canonical data', () => {
  const project = temporaryDirectory('nmnm-opencode-large-write-');
  const home = temporaryDirectory('nmnm-opencode-large-write-home-');
  try {
    const base = join(home, '.local/share/nanomneme');
    mkdirSync(base, { recursive: true });
    writeFileSync(join(base, 'config.jsonc'), '{"logging":{"enabled":true}}');
    const ctx = storeContext({ directory: project, home, platform: 'darwin' });
    const call = (name, params) => {
      const result = runBridge({ op: 'tool', name, params, ctx });
      assert.equal(result.ok, true, result.error);
      assert.ok(Buffer.byteLength(result.text, 'utf8') <= 50 * 1024);
      return JSON.parse(result.text);
    };
    const retained = call('retain_memory', { content: 'x'.repeat(1200 * 1024) + String.fromCharCode(0) + 'tail' });
    assert.equal(retained.truncated, true);
    const id = retained.memory.id;
    const patched = call('retain_memory', { id, metadata: { source: 'opencode', huge: 'z'.repeat(1200 * 1024) } });
    assert.equal(patched.memory.id, id);
    assert.equal(call('recall_memory', { id }).memory.id, id);
    const retrieved = call('retrieve_memory', {});
    assert.equal(retrieved.total, 1);
    assert.equal(retrieved.items[0].id, id);
    assert.equal(call('remove_memory', { id }).mode, 'soft');
    const node = process.env.NMNM_NODE || (typeof globalThis.Bun === 'undefined' ? process.execPath : 'node');
    const snapshot = JSON.parse(execFileSync(node, ['--input-type=module', '-e', `
      import { open } from '@openlines/nmnm-core';
      const store = open(process.argv[1], { readOnly: true });
      try {
        const records = store.export();
        console.log(JSON.stringify({ total: records.length, id: records[0]?.id,
          contentMatches: records[0]?.content === 'x'.repeat(1200 * 1024) + String.fromCharCode(0) + 'tail',
          metadataMatches: records[0]?.metadata.huge === 'z'.repeat(1200 * 1024),
          removed: Boolean(records[0]?.removed_at) }));
      } finally { store.close(); }
    `, join(project, '.nanomneme/memory.db')], { cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8' }));
    assert.deepEqual(snapshot, { total: 1, id, contentMatches: true, metadataMatches: true, removed: true });
    const logs = readFileSync(join(base, 'logs/nmnm-opencode.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.deepEqual(logs.map(record => [record.operation, record.status]), [
      ['retain', 'ok'], ['retain', 'ok'], ['recall', 'ok'], ['retrieve', 'ok'], ['remove', 'ok'],
    ]);
  } finally {
    rmSync(project, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('post-start transport failures report unknown outcomes without contradictory logs', { skip: process.platform === 'win32' }, () => {
  const directory = temporaryDirectory('nmnm-opencode-transport-failure-');
  try {
    const node = process.env.NMNM_NODE || (typeof globalThis.Bun === 'undefined' ? process.execPath : 'node');
    const executable = join(directory, 'bridge-fixture');
    const ctx = storeContext({ directory, home: directory, platform: 'darwin' });
    const request = { op: 'tool', name: 'retain_memory', params: { content: 'x' }, ctx };
    const records = [];
    for (const [body, message] of [
      ["process.stdout.write('x'.repeat(2 * 1024 * 1024))", /ENOBUFS/],
      ['process.exitCode = 9', /status 9/],
      ["process.stdout.write('not JSON')", /invalid JSON/],
    ]) {
      writeFileSync(executable, `#!/usr/bin/env ${node}\n${body}\n`, { mode: 0o700 });
      const result = runBridge(request, { execPath: executable, logger: recordingLogger(records) });
      assert.equal(result.ok, false);
      assert.match(result.error, message);
      assert.match(result.error, /outcome unknown.*check the store before retrying/i);
      assert.equal(records.length, 0);
    }
    const denied = join(directory, 'not-executable');
    writeFileSync(denied, 'not executable', { mode: 0o600 });
    const result = runBridge(request, { execPath: denied, logger: recordingLogger(records) });
    assert.equal(result.ok, false);
    assert.match(result.error, /EACCES/);
    assert.equal(records.length, 1);
    assert.equal(records[0].error.message, result.error);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
