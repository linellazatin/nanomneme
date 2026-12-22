import assert from 'node:assert/strict';
import { access, mkdtemp } from 'node:fs/promises';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import test from 'node:test';

import { open } from '../src/index.js';

async function createStore(t) {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-'));
  const store = open(join(directory, 'memory.db'));
  t.after(() => store.close());
  return store;
}

test('new project database creates a sibling gitignore', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-ignore-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, '.nanomneme', 'memory.db');
  open(path).close();
  assert.equal(readFileSync(join(directory, '.nanomneme', '.gitignore'), 'utf8'), '*\n');
});

test('project ignore creation preserves existing directories, files and databases', async t => {
  const root = await mkdtemp(join(tmpdir(), 'nmnm-ignore-existing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '.nanomneme');
  mkdirSync(dir);
  const path = join(dir, 'memory.db');
  open(path).close();
  assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), '*\n');
  unlinkSync(join(dir, '.gitignore'));
  open(path).close();
  assert.equal(existsSync(join(dir, '.gitignore')), false);
  unlinkSync(path);
  writeFileSync(join(dir, '.gitignore'), '!keep\n');
  open(path).close();
  assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), '!keep\n');
  unlinkSync(path);
  unlinkSync(join(dir, '.gitignore'));
  symlinkSync('absent', join(dir, '.gitignore'));
  open(path).close();
  assert.equal(readlinkSync(join(dir, '.gitignore')), 'absent');
  assert.equal(existsSync(join(dir, 'absent')), false);
});

test('project ignore only accompanies new matching writable database creation', async t => {
  const root = await mkdtemp(join(tmpdir(), 'nmnm-ignore-paths-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const missing = join(root, 'missing', '.nanomneme', 'memory.db');
  assert.throws(() => open(missing, { create: false }));
  assert.throws(() => open(missing, { readOnly: true }));
  assert.equal(existsSync(join(root, 'missing')), false);
  for (const path of [join(root, 'other', 'memory.db'), join(root, '.nanomneme', 'other.db'), join(root, '.local', 'share', 'nanomneme', 'memory.db')]) {
    open(path).close();
  }
  open(':memory:').close();
  assert.equal(existsSync(join(root, 'other', '.gitignore')), false);
  assert.equal(existsSync(join(root, '.nanomneme', '.gitignore')), false);
  assert.equal(existsSync(join(root, '.local', 'share', 'nanomneme', '.gitignore')), false);
});

test('project ignore hides the store and sidecars from Git', async t => {
  const root = await mkdtemp(join(tmpdir(), 'nmnm-ignore-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', root]);
  open(join(root, '.nanomneme', 'memory.db')).close();
  for (const file of ['memory.db', 'memory.db-wal', 'memory.db-shm', 'memory.db-journal', '.gitignore', 'nmnm.jsonc']) {
    const path = `.nanomneme/${file}`;
    assert.equal(execFileSync('git', ['-C', root, 'check-ignore', '--no-index', path], { encoding: 'utf8' }).trim(), path);
  }
});

test('failed project ignore creation prevents the database and can be retried', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'nmnm-ignore-error-'));
  const dir = join(root, '.nanomneme');
  mkdirSync(dir);
  t.after(() => { chmodSync(dir, 0o700); rmSync(root, { recursive: true, force: true }); });
  chmodSync(dir, 0o500);
  assert.throws(() => open(join(dir, 'memory.db')), { code: 'EACCES' });
  assert.equal(existsSync(join(dir, 'memory.db')), false);
  chmodSync(dir, 0o700);
  open(join(dir, 'memory.db')).close();
  assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), '*\n');
});

test('core creates stores with long valid database filenames', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-long-store-'));
  for (const length of [210, 240]) {
    const path = join(directory, 'x'.repeat(length) + '.db');
    const store = open(path);
    try {
      const memory = store.retain({ content: 'Long filename survives initialization' });
      assert.equal(store.recall({ id: memory.id }).content, memory.content);
      assert.equal(store.verify().ok, true);
    } finally { store.close(); }
  }
  assert.equal(readdirSync(directory).length, 2);
});

test('dangling database symlinks never create their missing targets', { skip: process.platform === 'win32' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-dangling-store-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const target = join(directory, 'target.db');
  for (const [label, destination] of [['absolute', target], ['relative', 'target.db']]) {
    const path = join(directory, `${label}.db`);
    symlinkSync(destination, path);
    for (const options of [{}, { create: false }, { readOnly: true }]) {
      assert.throws(() => { const store = open(path, options); store.close(); });
      await assert.rejects(access(target));
      assert.equal(readlinkSync(path), destination);
    }
  }
  assert.deepEqual(readdirSync(directory).sort(), ['absolute.db', 'relative.db']);
});

test('existing database symlinks remain writable', { skip: process.platform === 'win32' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-existing-store-link-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const target = join(directory, 'target.db');
  const original = open(target);
  const record = original.retain({ content: 'Existing linked store' });
  original.close();
  const alias = join(directory, 'alias.db');
  symlinkSync('target.db', alias);
  const linked = open(alias);
  try {
    assert.equal(linked.retain({ id: record.id, content: 'Updated through alias' }).content, 'Updated through alias');
    assert.equal(linked.verify().ok, true);
  } finally { linked.close(); }
  assert.deepEqual(readdirSync(directory).sort(), ['alias.db', 'target.db']);
});

test('retain rejects malformed Unicode without changing records and preserves valid pairs', async (t) => {
  const store = await createStore(t);
  const content = 'Valid \ud83d\ude00 東京 text';
  const memory = store.retain({ content });
  assert.equal(memory.content, content);
  for (const content of ['before\ud800after', 'before\udc00after', '\ud800\ud800', '\udc00\ud800']) {
    assert.throws(() => store.retain({ content }), error => error instanceof TypeError && /Unicode/.test(error.message));
    assert.throws(() => store.retain({ id: memory.id, content }), error => error instanceof TypeError && /Unicode/.test(error.message));
  }
  assert.deepEqual(store.export(), [memory]);
});

test('embedded NUL content round-trips through reads, transfers and read-only reopen', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-core-nul-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const contents = ['\0leading', 'alpha\0beta', 'trailing\0', '\0', '東京\0😀'];
  const records = contents.map(content => {
    const memory = store.retain({ content, tags: ['nul'], metadata: { note: 'meta\0data' } });
    assert.equal(memory.content, content);
    assert.deepEqual(store.recall({ id: memory.id }), memory);
    return memory;
  });
  const expected = [...records].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(store.retrieve({ order_by: 'id', limit: 100 }).items, expected);
  const found = store.retrieve({ query: 'beta' });
  assert.equal(found.total, 1);
  assert.equal(found.items[0].content, 'alpha\0beta');
  assert.deepEqual(store.export(), expected);
  assert.equal(store.verify().ok, true);
  const imported = await createStore(t);
  imported.import(store.export());
  assert.deepEqual(imported.export(), expected);
  assert.equal(imported.verify().ok, true);
  const reader = open(path, { readOnly: true });
  try {
    assert.deepEqual(reader.export(), expected);
    assert.equal(reader.verify().ok, true);
  } finally { reader.close(); }
});

test('unrelated patches and restoration preserve embedded NUL bytes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-core-nul-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const content = 'alpha\0beta';
  const memory = store.retain({ content });
  const raw = new DatabaseSync(path);
  try {
    const bytes = () => raw.prepare('SELECT hex(content) AS bytes FROM memories WHERE id = ?').get(memory.id).bytes;
    const expected = Buffer.from(content).toString('hex').toUpperCase();
    assert.equal(bytes(), expected);
    const patched = store.retain({ id: memory.id, importance: 0.8 });
    assert.equal(bytes(), expected);
    assert.equal(patched.content, content);
    store.remove({ id: memory.id });
    const restored = store.retain({ id: memory.id });
    assert.equal(restored.content, content);
    assert.equal(bytes(), expected);
    assert.equal(store.verify().ok, true);
  } finally { raw.close(); }
});

test('verification detects FTS differences after embedded NUL', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-core-nul-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const memory = store.retain({ content: 'alpha\0original' });
  const raw = new DatabaseSync(path);
  try {
    for (const content of ['alpha\0different', new Uint8Array([97, 0, 98]), 42, null]) {
      raw.prepare('UPDATE memories_fts SET content = ? WHERE rowid = (SELECT rowid FROM memories WHERE id = ?)').run(content, memory.id);
      assert.deepEqual(store.verify().issues, [{ code: 'fts_mismatch', count: 1, ids: [memory.id] }]);
    }
  } finally { raw.close(); }
});

test('verification rejects field and tag suffixes hidden after embedded NUL', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-core-nul-verification-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const memory = store.retain({ content: 'Verification probe' });
  const raw = new DatabaseSync(path);
  try {
    const { rowid } = raw.prepare('SELECT rowid FROM memories WHERE id = ?').get(memory.id);
    for (const field of ['id', 'kind', 'scope', 'namespace', 'created_at', 'updated_at', 'metadata']) {
      const original = field === 'metadata' ? JSON.stringify(memory.metadata) : memory[field];
      const invalid = original + '\0tail';
      raw.prepare(`UPDATE memories SET ${field} = ? WHERE rowid = ?`).run(invalid, rowid);
      assert.deepEqual(store.verify().issues, [{ code: 'memory_field', count: 1, ids: [field === 'id' ? invalid : memory.id] }], field);
      raw.prepare(`UPDATE memories SET ${field} = ? WHERE rowid = ?`).run(original, rowid);
    }
    raw.prepare('INSERT INTO memory_tags(memory_id, tag) VALUES (?, ?)').run(memory.id, 'tag\0tail');
    assert.deepEqual(store.verify().issues, [{ code: 'tag_field', count: 1, ids: [memory.id] }]);
  } finally { raw.close(); }
});

test('schema version suffixes hidden after embedded NUL are rejected', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-core-nul-version-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'memory.db');
  const store = open(path);
  store.close();
  const raw = new DatabaseSync(path);
  try { raw.prepare("UPDATE nmnm_meta SET value = ? WHERE key = 'schema_version'").run('1\0tail'); }
  finally { raw.close(); }
  for (const options of [{}, { readOnly: true }]) {
    assert.throws(() => { const reopened = open(path, options); reopened.close(); }, /schema_version/);
  }
});

test('canonical import rejects malformed Unicode atomically', async (t) => {
  const store = await createStore(t);
  const memory = store.retain({ content: 'Canonical Unicode template' });
  for (const content of ['before\ud800after', 'before\udc00after']) {
    assert.throws(() => store.import([
      { ...memory, id: '11111111-1111-4111-8111-111111111111', content: 'Valid preceding record' },
      { ...memory, id: '22222222-2222-4222-8222-222222222222', content },
    ]), error => error instanceof TypeError && /Unicode/.test(error.message));
    assert.deepEqual(store.export(), [memory]);
  }
});

test('concurrent first-use writers all see a complete initialized store', { timeout: 15000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nmnm-first-use-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, '.nanomneme');
  const path = join(directory, 'memory.db');
  const gate = new SharedArrayBuffer(4);
  let ready = 0;
  let release;
  const started = new Promise(resolve => { release = resolve; });
  const jobs = Array.from({ length: 12 }, (_, index) => new Promise((resolve, reject) => {
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      (async () => {
        const { open } = await import(workerData.core);
        parentPort.postMessage({ ready: true });
        if (Atomics.wait(new Int32Array(workerData.gate), 0, 0, 10000) === 'timed-out') throw new Error('Start gate timed out');
        try {
          const store = open(workerData.path);
          if (require('node:fs').readFileSync(require('node:path').join(require('node:path').dirname(workerData.path), '.gitignore'), 'utf8') !== '*\\n') throw new Error('Incomplete ignore file');
          try { store.retain({ content: 'First-use writer ' + workerData.index }); }
          finally { store.close(); }
          parentPort.postMessage({ ok: true });
        } catch (error) { parentPort.postMessage({ error: error.message }); }
      })();
    `, { eval: true, execArgv: [], workerData: { core: new URL('../src/index.js', import.meta.url).href, path, gate, index } });
    t.after(() => worker.terminate());
    let result;
    worker.on('message', message => {
      if (message.ready) { if (++ready === 12) release(); }
      else result = message;
    });
    worker.once('error', reject);
    worker.once('exit', code => code === 0 && result ? resolve(result) : reject(new Error('Worker exited without a result')));
  }));
  await started;
  Atomics.store(new Int32Array(gate), 0, 1);
  Atomics.notify(new Int32Array(gate), 0, 12);
  assert.deepEqual(await Promise.all(jobs), Array.from({ length: 12 }, () => ({ ok: true })));
  const store = open(path, { readOnly: true });
  try { assert.equal(store.export().length, 12); assert.equal(store.verify().ok, true); }
  finally { store.close(); }
  assert.deepEqual(readdirSync(directory).sort(), ['.gitignore', 'memory.db']);
});

test('canonical import rejects null metadata without changing records', async (t) => {
  const store = await createStore(t);
  const memory = store.retain({ content: 'Canonical object' });
  assert.throws(() => store.import([{ ...memory, id: '11111111-1111-4111-8111-111111111111', metadata: null }]), /metadata/);
  assert.deepEqual(store.export(), [memory]);
});

test('verify reports stored null metadata rather than treating it as an object', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-null-metadata-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => store.close());
  const memory = store.retain({ content: 'Metadata integrity' });
  const raw = new DatabaseSync(path);
  try { raw.prepare('UPDATE memories SET metadata = ? WHERE id = ?').run('null', memory.id); }
  finally { raw.close(); }
  assert.deepEqual(store.verify().issues, [{ code: 'memory_field', count: 1, ids: [memory.id] }]);
});

test('range selectors reject inherited operator names as validation errors', async (t) => {
  const store = await createStore(t);
  for (const field of ['importance', 'confidence']) {
    for (const key of ['constructor', '__proto__', 'toString']) {
      assert.throws(() => store.retrieve({ [field]: JSON.parse(`{"${key}":0.5}`) }), error => error instanceof TypeError && /unsupported operator/.test(error.message));
    }
  }
  const memory = store.retain({ content: 'Valid range', importance: 0.8 });
  assert.equal(store.retrieve({ importance: { gte: 0.7, lte: 0.9 } }).items[0].id, memory.id);
});

function runContendedOperation(t, path, operation, input, releaseWriter = () => {}, hold = null) {
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    (async () => {
      const { DatabaseSync } = await import('node:sqlite');
      const { open } = await import(workerData.core);
      const store = open(workerData.path, { create: false });
      const exec = DatabaseSync.prototype.exec;
      DatabaseSync.prototype.exec = function (sql) {
        if (sql === 'BEGIN IMMEDIATE') parentPort.postMessage({ type: 'write_requested' });
        if (sql === 'COMMIT' && workerData.commitGate) {
          parentPort.postMessage({ type: 'commit_pending' });
          if (Atomics.wait(new Int32Array(workerData.commitGate), 0, 0, 7000) === 'timed-out') throw new Error('Writer coordination timed out');
        }
        return exec.call(this, sql);
      };
      try {
        parentPort.postMessage({ type: 'result', value: store[workerData.operation](workerData.input) });
      } catch (error) {
        parentPort.postMessage({ type: 'result', error: { name: error.name, message: error.message, code: error.code } });
      } finally { store.close(); }
    })().catch(error => { throw error; });
  `, { eval: true, workerData: { core: new URL('../src/index.js', import.meta.url).href, path, operation, input, commitGate: hold?.gate } });
  t.after(() => worker.terminate());
  return new Promise((resolve, reject) => {
    let result;
    worker.on('message', message => {
      if (message.type === 'write_requested') {
        try { releaseWriter(); } catch (error) { reject(error); }
      } else if (message.type === 'commit_pending') hold.ready();
      else result = message;
    });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code !== 0 || !result) reject(new Error(`SQLite worker exited ${code} without a result`));
      else resolve(result);
    });
  });
}

function afterSqlRead(match, mutation, work) {
  const prepare = DatabaseSync.prototype.prepare;
  let fired = false;
  DatabaseSync.prototype.prepare = function (sql) {
    const statement = prepare.call(this, sql);
    if (match(sql)) {
      for (const method of ['get', 'all']) {
        const execute = statement[method];
        statement[method] = function (...args) {
          const result = execute.apply(this, args);
          if (!fired) { fired = true; mutation(); }
          return result;
        };
      }
    }
    return statement;
  };
  try {
    const result = work();
    assert.equal(fired, true, 'the concurrent writer must run after the selected read');
    return result;
  } finally { DatabaseSync.prototype.prepare = prepare; }
}

test('a contended content patch preserves an unrelated committed importance change', { timeout: 10000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-contended-patch-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => store.close());
  const memory = store.retain({ content: 'Original', importance: 0.5 });
  const gate = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  let ready;
  const held = new Promise(resolve => { ready = resolve; });
  const writer = runContendedOperation(t, path, 'retain', { id: memory.id, importance: 0.9 }, undefined, { gate, ready });
  await Promise.race([held, writer.then(() => { throw new Error('Writer finished before holding its transaction'); })]);
  const release = () => { Atomics.store(new Int32Array(gate), 0, 1); Atomics.notify(new Int32Array(gate), 0); };
  let result;
  try { result = await runContendedOperation(t, path, 'retain', { id: memory.id, content: 'Updated' }, release); }
  finally { release(); }
  assert.equal((await writer).error, undefined);
  assert.equal(result.error, undefined);
  assert.equal(result.value.content, 'Updated');
  assert.equal(result.value.importance, 0.9);
  assert.equal(store.recall({ id: memory.id }).importance, 0.9);
});

test('a contended removal observes a committed expiry instead of removing a stale target', { timeout: 10000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-contended-remove-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); store.close(); });
  const memory = store.retain({ content: 'Expiry target' });
  // Use the same bounded wait as core if the contender briefly holds a read lock.
  raw.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE');
  raw.prepare('UPDATE memories SET expires_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', memory.id);
  const result = await runContendedOperation(t, path, 'remove', { id: memory.id }, () => raw.exec('COMMIT'));
  assert.equal(result.error, undefined);
  assert.equal(result.value, null);
  assert.equal(store.export()[0].removed_at, null);
});

test('a contended import reports a committed ID conflict before applying records', { timeout: 10000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-contended-import-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); store.close(); });
  const memory = store.retain({ content: 'Import conflict' });
  const [record] = store.export();
  store.remove({ id: memory.id, mode: 'purge' });
  // The raw fixture writer must not fail immediately on a transient read lock at COMMIT.
  raw.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE');
  raw.prepare('INSERT INTO memories (id, content, kind, scope, namespace, importance, confidence, created_at, updated_at, expires_at, removed_at, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(record.id, record.content, record.kind, record.scope, record.namespace, record.importance, record.confidence, record.created_at, record.updated_at, null, null, '{}');
  raw.prepare('INSERT INTO memories_fts(rowid, content) SELECT rowid, content FROM memories WHERE id = ?').run(record.id);
  const result = await runContendedOperation(t, path, 'import', [record], () => raw.exec('COMMIT'));
  assert.equal(result.error?.name, 'RangeError');
  assert.match(result.error.message, /already exists/);
  assert.deepEqual(store.export(), [record]);
  assert.equal(store.verify().ok, true);
});

for (const operation of ['recall', 'export', 'retrieve', 'verify']) test(`${operation} keeps one snapshot while another connection commits`, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-snapshot-'));
  const path = join(directory, 'memory.db');
  const reader = open(path);
  const writer = open(path);
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA journal_mode = WAL');
  t.after(() => { raw.close(); writer.close(); reader.close(); });
  const memory = writer.retain({ content: 'Before', tags: ['before'] });
  const result = afterSqlRead(
    sql => operation === 'recall' ? sql.includes('FROM memories m WHERE m.id = ?')
      : operation === 'export' ? sql.includes('FROM memories m ORDER BY m.id')
        : operation === 'retrieve' ? sql.startsWith('SELECT COUNT(*) AS total FROM memories m')
          : sql.startsWith('SELECT m.rowid, ') && sql.endsWith(' FROM memories m ORDER BY m.id'),
    () => writer.retain({ id: memory.id, content: 'After', tags: ['after'] }),
    () => operation === 'recall' ? reader.recall({ id: memory.id })
      : operation === 'export' ? reader.export()
        : operation === 'retrieve' ? reader.retrieve({ query: 'Before' }) : reader.verify(),
  );
  if (operation === 'verify') assert.equal(result.ok, true);
  else {
    const item = operation === 'recall' ? result : operation === 'export' ? result[0] : result.items[0];
    if (operation === 'retrieve') assert.equal(result.total, 1);
    assert.equal(item?.content, 'Before');
    assert.deepEqual(item.tags, ['before']);
  }
  assert.equal(writer.recall({ id: memory.id }).content, 'After');
});

test('patch input getters run before locking and each supplied field is read once', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-input-before-lock-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const writer = open(path);
  t.after(() => { writer.close(); store.close(); });
  const memory = store.retain({ content: 'Original' });
  let reads = 0;
  const result = store.retain({ id: memory.id, get content() {
    reads += 1;
    writer.retain({ id: memory.id, importance: 0.9 });
    return 'Updated';
  } });
  assert.equal(reads, 1);
  assert.equal(result.importance, 0.9);
  assert.equal(result.content, 'Updated');
});

test('a failed patch restores record, tags, and search while preserving an automatic rollback error', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-patch-rollback-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); store.close(); });
  const memory = store.retain({ content: 'Original rollback target', tags: ['original'] });
  raw.exec("CREATE TRIGGER reject_tag BEFORE INSERT ON memory_tags WHEN NEW.tag = 'rollback' BEGIN SELECT RAISE(ROLLBACK, 'injected tag rollback'); END");
  assert.throws(() => store.retain({ id: memory.id, content: 'Replacement', tags: ['rollback'] }), /injected tag rollback/);
  assert.deepEqual(store.recall({ id: memory.id }), memory);
  assert.equal(store.retrieve({ query: 'Original' }).total, 1);
  assert.equal(store.retrieve({ query: 'Replacement' }).total, 0);
  assert.equal(store.verify().ok, true);
  assert.equal(store.retain({ id: memory.id, importance: 0.9 }).importance, 0.9);
});

test('failed soft removal and purge restore canonical rows, tags, and FTS', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-remove-rollback-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); store.close(); });
  const memory = store.retain({ content: 'Removal rollback target', tags: ['original'] });
  raw.exec("CREATE TRIGGER reject_soft BEFORE UPDATE OF removed_at ON memories BEGIN SELECT RAISE(ABORT, 'injected removal failure'); END");
  raw.exec("CREATE TRIGGER reject_purge BEFORE DELETE ON memories BEGIN SELECT RAISE(ABORT, 'injected removal failure'); END");
  for (const mode of ['soft', 'purge']) {
    assert.throws(() => store.remove({ id: memory.id, mode }), /injected removal failure/);
    assert.deepEqual(store.recall({ id: memory.id }), memory);
    assert.equal(store.retrieve({ query: 'Removal' }).total, 1);
    assert.equal(store.verify().ok, true);
  }
});

test('a mid-import write failure rolls back the complete batch and its search index', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-import-rollback-'));
  const path = join(directory, 'memory.db');
  const target = open(path);
  const source = open(':memory:');
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); source.close(); target.close(); });
  source.retain({ content: 'First import record' });
  source.retain({ content: 'Rejected import record', tags: ['rollback'] });
  const records = source.export().sort((left, right) => left.tags.length - right.tags.length);
  raw.exec("CREATE TRIGGER reject_tag BEFORE INSERT ON memory_tags WHEN NEW.tag = 'rollback' BEGIN SELECT RAISE(ABORT, 'injected import failure'); END");
  assert.throws(() => target.import(records), /injected import failure/);
  assert.deepEqual(target.export(), []);
  assert.equal(target.retrieve({ query: 'import' }).total, 0);
  assert.equal(target.verify().ok, true);
});

test('retain returns its own committed record even if another writer immediately patches it', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-return-snapshot-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const writer = open(path);
  t.after(() => { writer.close(); store.close(); });
  const memory = store.retain({ content: 'Original' });
  const exec = DatabaseSync.prototype.exec;
  let fired = false;
  DatabaseSync.prototype.exec = function (sql) {
    const result = exec.call(this, sql);
    if (sql === 'COMMIT' && !fired) {
      fired = true;
      writer.retain({ id: memory.id, content: 'Later commit', tags: ['later'] });
    }
    return result;
  };
  let result;
  try { result = store.retain({ id: memory.id, content: 'My commit', tags: ['mine'] }); }
  finally { DatabaseSync.prototype.exec = exec; }
  assert.equal(fired, true);
  assert.equal(result.content, 'My commit');
  assert.deepEqual(result.tags, ['mine']);
  assert.equal(store.recall({ id: memory.id }).content, 'Later commit');
});

test('a writer held beyond the busy timeout leaves a rejected patch unapplied', { timeout: 10000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-busy-timeout-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); store.close(); });
  const memory = store.retain({ content: 'Busy target', tags: ['original'] });
  raw.exec('BEGIN IMMEDIATE');
  const result = await runContendedOperation(t, path, 'retain', { id: memory.id, content: 'Rejected', tags: ['rejected'] });
  assert.match(result.error?.message ?? '', /locked|busy/i);
  raw.exec('ROLLBACK');
  assert.deepEqual(store.recall({ id: memory.id }), memory);
  assert.equal(store.verify().ok, true);
  assert.equal(store.retain({ id: memory.id, content: 'Recovered' }).content, 'Recovered');
});

test('new databases and directories are private under a permissive umask', { skip: process.platform === 'win32' }, (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'nmnm-permissions-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  chmodSync(directory, 0o755);
  const path = join(directory, 'private', 'nested', 'memory.db');
  const previous = process.umask(0);
  let store;
  try {
    store = open(path);
    store.retain({ content: 'Private memory' });
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(statSync(join(directory, 'private')).mode & 0o777, 0o700);
    assert.equal(statSync(join(directory, 'private', 'nested')).mode & 0o777, 0o700);
    assert.equal(statSync(directory).mode & 0o777, 0o755);
    assert.equal(process.umask(), 0);
  } finally { store?.close(); process.umask(previous); }
});

test('verify reports existing unsafe permissions without changing files or directories', { skip: process.platform === 'win32' }, (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'nmnm-existing-permissions-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'memory.db');
  open(path).close();
  chmodSync(path, 0o644);
  chmodSync(directory, 0o755);
  const store = open(path, { readOnly: true });
  try {
    assert.deepEqual(store.verify().issues, [{ code: 'file_permissions', count: 1, ids: ['database'] }]);
    assert.equal(statSync(path).mode & 0o777, 0o644);
    assert.equal(statSync(directory).mode & 0o777, 0o755);
  } finally { store.close(); }
  const writable = open(path);
  writable.close();
  assert.equal(statSync(path).mode & 0o777, 0o644);
});

test('permission verification keeps the database path when the working directory changes', { skip: process.platform === 'win32' }, (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'nmnm-permissions-cwd-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const original = process.cwd();
  let store;
  try {
    process.chdir(directory);
    store = open('memory.db');
    process.chdir(original);
    assert.equal(store.verify().ok, true);
  } finally { process.chdir(original); store?.close(); }
});

test('new database rollback journals and WAL files remain private', { skip: process.platform === 'win32' }, (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'nmnm-sidefile-permissions-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'memory.db');
  const previous = process.umask(0);
  let store, raw;
  try {
    store = open(path);
    const memory = store.retain({ content: 'Journal target' });
    raw = new DatabaseSync(path);
    raw.exec('BEGIN IMMEDIATE');
    raw.prepare('UPDATE memories SET importance = ? WHERE id = ?').run(0.9, memory.id);
    assert.equal(statSync(`${path}-journal`).mode & 0o777, 0o600);
    raw.exec('ROLLBACK; PRAGMA journal_mode = WAL');
    store.retain({ content: 'WAL target' });
    for (const suffix of ['-wal', '-shm']) assert.equal(statSync(`${path}${suffix}`).mode & 0o777, 0o600);
    assert.equal(store.verify().ok, true);
    chmodSync(`${path}-wal`, 0o644);
    assert.deepEqual(store.verify().issues, [{ code: 'file_permissions', count: 1, ids: ['wal'] }]);
  } finally { raw?.close(); store?.close(); process.umask(previous); }
});

test('verify checks real WAL and shared-memory permissions through database aliases', { skip: process.platform === 'win32' }, (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'nmnm-alias-permissions-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });
  raw.exec('PRAGMA journal_mode = WAL');
  store.retain({ content: 'Private WAL content' });
  const fileAlias = join(directory, 'alias.db');
  const directoryAlias = join(directory, 'directory-alias');
  symlinkSync(path, fileAlias);
  symlinkSync(directory, directoryAlias, 'dir');
  for (const suffix of ['-wal', '-shm']) chmodSync(path + suffix, 0o644);
  const expected = [{ code: 'file_permissions', count: 2, ids: ['shm', 'wal'] }];
  assert.deepEqual(store.verify().issues, expected);
  const before = readFileSync(path + '-wal');
  for (const alias of [fileAlias, join(directoryAlias, 'memory.db')]) {
    const reader = open(alias, { readOnly: true });
    try { assert.deepEqual(reader.verify().issues, expected); }
    finally { reader.close(); }
  }
  assert.deepEqual(readFileSync(path + '-wal'), before);
  for (const suffix of ['-wal', '-shm']) assert.equal(statSync(path + suffix).mode & 0o777, 0o644);
});

test('open refuses a missing database when creation is disabled', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-open-'));
  const path = join(directory, 'missing.db');

  assert.throws(() => open(path, { create: false }), /does not exist/);
});

test('open readOnly mode refuses a missing database without creating it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-read-only-missing-'));
  const path = join(directory, 'missing.db');
  let store;

  try {
    assert.throws(() => { store = open(path, { readOnly: true }); }, /does not exist/);
  } finally {
    store?.close();
  }
  await assert.rejects(access(path));
});

test('open readOnly mode permits reads and rejects writes', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-read-only-'));
  const path = join(directory, 'memory.db');
  const writable = open(path);
  const memory = writable.retain({ content: 'Read-only target' });
  writable.close();
  const readOnly = open(path, { readOnly: true });
  t.after(() => readOnly.close());

  assert.equal(readOnly.recall({ id: memory.id }).id, memory.id);
  assert.throws(() => readOnly.retain({ content: 'Rejected write' }), /readonly/);
});

test('open validates the readOnly option before filesystem changes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-read-only-option-'));
  const path = join(directory, 'missing.db');

  assert.throws(() => open(path, { readOnly: 'yes' }), /readOnly must be a boolean/);
  await assert.rejects(access(path));
});

const legacyPerformanceIndexName = 'nmnm_perf_v1_live_updated';
const sourcePerformanceIndexName = 'nmnm_perf_v2_live_updated_source';
const performanceIndexName = 'nmnm_perf_v3_live_recency_counts';
const recencyExpression = "unixepoch(updated_at, 'subsec')";
const sourceExpression = "CASE WHEN json_valid(metadata) THEN json_extract(metadata, '$.source') END";
const performanceIndexDefinitions = [
  [legacyPerformanceIndexName, 'updated_at DESC, id, expires_at, namespace'],
  [sourcePerformanceIndexName, `updated_at DESC, id, expires_at, namespace, ${sourceExpression}`],
  [performanceIndexName, `${recencyExpression} DESC, id, expires_at, namespace, ${sourceExpression}, kind, scope, importance, confidence, removed_at`],
];

async function indexlessStore(t) {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-optional-index-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  store.retain({ content: 'Existing compatible store', tags: ['existing'] });
  const records = store.export();
  store.close();
  const raw = new DatabaseSync(path);
  for (const [name] of performanceIndexDefinitions) raw.exec(`DROP INDEX IF EXISTS ${name}`);
  t.after(() => raw.close());
  return { path, raw, records };
}

test('writable opens install an optional covering index without changing canonical schema or records', async (t) => {
  const { path, raw, records } = await indexlessStore(t);
  const reader = open(path, { readOnly: true });
  const before = readFileSync(path);
  assert.equal(reader.verify().ok, true);
  assert.deepEqual(reader.export(), records);
  reader.close();
  assert.deepEqual(readFileSync(path), before);
  const writer = open(path, { create: false });
  t.after(() => writer.close());
  assert.deepEqual(writer.export(), records);
  assert.equal(raw.prepare("SELECT value FROM nmnm_meta WHERE key = 'schema_version'").get().value, '1');
  const index = raw.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(performanceIndexName);
  assert(index?.sql.includes(`${recencyExpression} DESC, id, expires_at, namespace`));
  const plan = raw.prepare('EXPLAIN QUERY PLAN SELECT COUNT(*) FROM memories WHERE removed_at IS NULL AND (expires_at IS NULL OR expires_at > ?)').all('2026-01-01T00:00:00.000Z');
  assert(plan.some(row => performanceIndexDefinitions.some(([name]) => row.detail.includes(name))));
  const installed = readFileSync(path);
  const second = open(path, { create: false });
  second.close();
  assert.deepEqual(readFileSync(path), installed);
});

for (const [operation, name] of [['CREATE INDEX', performanceIndexName], ['DROP INDEX', legacyPerformanceIndexName], ['DROP INDEX', sourcePerformanceIndexName]]) {
  test(`failed ${operation} ${name} rolls back the optional-index replacement`, async (t) => {
    const { path, raw, records } = await indexlessStore(t);
    for (const [legacy, columns] of performanceIndexDefinitions.slice(0, -1)) raw.exec(`CREATE INDEX ${legacy} ON memories(${columns}) WHERE removed_at IS NULL`);
    const before = readFileSync(path);
    const exec = DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec = function (sql) {
      const result = exec.call(this, sql);
      if (sql.startsWith(`${operation} ${name}`)) throw new Error('Injected index failure');
      return result;
    };
    try { assert.throws(() => open(path, { create: false }), /Injected index failure/); }
    finally { DatabaseSync.prototype.exec = exec; }
    assert.equal(raw.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(performanceIndexName), undefined);
    for (const [legacy] of performanceIndexDefinitions.slice(0, -1)) assert(raw.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(legacy));
    assert.deepEqual(readFileSync(path), before);
    const reader = open(path, { readOnly: true });
    try { assert.deepEqual(reader.export(), records); assert.equal(reader.verify().ok, true); }
    finally { reader.close(); }
  });
}

for (const [name, columns] of performanceIndexDefinitions.slice(0, -1)) test(`${name} stores remain healthy read-only and replace their index on the next writable open`, async (t) => {
  const { path, raw, records } = await indexlessStore(t);
  raw.exec(`CREATE INDEX ${name} ON memories(${columns}) WHERE removed_at IS NULL`);
  const before = readFileSync(path);
  const reader = open(path, { readOnly: true });
  try { assert.equal(reader.verify().ok, true); assert.deepEqual(reader.export(), records); }
  finally { reader.close(); }
  assert.deepEqual(readFileSync(path), before);
  const writer = open(path, { create: false });
  try { assert.equal(writer.verify().ok, true); assert.deepEqual(writer.export(), records); }
  finally { writer.close(); }
  assert(raw.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(performanceIndexName));
  assert.equal(raw.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(name), undefined);
});

test('read-only v2 stores retain their source-count hint without installing v3', async (t) => {
  const { path, raw } = await indexlessStore(t);
  const [, columns] = performanceIndexDefinitions.find(([name]) => name === sourcePerformanceIndexName);
  raw.exec(`CREATE INDEX ${sourcePerformanceIndexName} ON memories(${columns}) WHERE removed_at IS NULL`);
  raw.prepare('UPDATE memories SET metadata = ?').run('{"source":"pi"}');
  raw.exec('ANALYZE memories');
  const before = readFileSync(path);
  const reader = open(path, { readOnly: true });
  t.after(() => reader.close());
  const { result, statements } = captureSql(() => reader.retrieve({ source: 'pi' }));
  assert.equal(result.total, 1);
  assert(statements.some(sql => sql.startsWith('SELECT COUNT(*)') && sql.includes(`INDEXED BY ${sourcePerformanceIndexName}`)));
  assert.equal(reader.verify().ok, true);
  assert.deepEqual(readFileSync(path), before);
});

test('verification reports malformed optional indexes without requiring missing ones or rejecting unrelated indexes', async (t) => {
  const { path, raw } = await indexlessStore(t);
  raw.exec(`CREATE INDEX ${performanceIndexName} ON memories(namespace); CREATE INDEX unrelated ON memories(kind)`);
  const store = open(path, { readOnly: true });
  t.after(() => store.close());
  assert.deepEqual(store.verify().issues, [{ code: 'performance_index', count: 1, ids: [performanceIndexName] }]);
  assert.equal(store.retrieve().total, 1);
});

for (const analyzed of [false, true]) test(`source-only counts stay covered ${analyzed ? 'with' : 'without'} planner statistics`, async (t) => {
  const { path, raw } = await indexlessStore(t);
  let store = open(path, { create: false });
  t.after(() => store.close());
  const selected = store.retain({ content: 'Source planning target', namespace: 'selected', metadata: { source: 'pi' }, tags: ['rare'] });
  const other = store.retain({ content: 'Source planning target', metadata: { source: 'pi' } });
  store.retain({ content: 'Source planning target', metadata: { source: 'claude-code' } });
  if (analyzed) {
    store.close();
    raw.exec('ANALYZE memories');
    store = open(path, { readOnly: true });
  }
  const before = readFileSync(path);
  const plans = [];
  const canonicalReads = [];
  const hinted = [];
  const prepare = DatabaseSync.prototype.prepare;
  DatabaseSync.prototype.prepare = function (sql) {
    const statement = prepare.call(this, sql);
    if (sql.startsWith('SELECT COUNT(*) AS total FROM memories m')) {
      const db = this;
      const get = statement.get;
      statement.get = function (...args) {
        plans.push(prepare.call(db, 'EXPLAIN QUERY PLAN ' + sql).all(...args).map(row => row.detail));
        const rootpage = prepare.call(db, "SELECT rootpage FROM sqlite_master WHERE name = 'memories'").get().rootpage;
        const program = prepare.call(db, 'EXPLAIN ' + sql).all(...args);
        const cursors = new Set(program.filter(row => row.opcode === 'OpenRead' && row.p2 === rootpage && row.p3 === 0).map(row => row.p1));
        canonicalReads.push(program.some(row => row.opcode === 'Column' && cursors.has(row.p1)));
        hinted.push(sql.includes('INDEXED BY'));
        return get.apply(this, args);
      };
    }
    return statement;
  };
  try {
    assert.equal(store.retrieve().total, 4);
    const source = store.retrieve({ source: 'pi', order_by: 'id' });
    assert.equal(source.total, 2);
    assert.deepEqual(source.items.map(row => row.id), [selected.id, other.id].sort());
    assert.equal(store.retrieve({ source: 'pi', namespace: 'selected' }).total, 1);
    assert.equal(store.retrieve({ source: 'pi', tags: ['rare'] }).total, 1);
    assert.equal(store.retrieve({ source: 'pi', query: 'planning' }).total, 2);
    for (const filter of [{ kind: 'note' }, { scope: 'project' }, { importance: { gte: 0 } }, { confidence: { gte: 0 } }]) {
      assert.equal(store.retrieve({ source: 'pi', ...filter }).total, 2);
    }
  } finally { DatabaseSync.prototype.prepare = prepare; }
  assert(plans[0].some(detail => detail.includes(performanceIndexName)), 'unfiltered counts retain a covering index');
  assert(plans[1].some(detail => detail.includes(performanceIndexName)), 'source-only counts use the source-aware covering index');
  assert.equal(canonicalReads[1], false, 'source-only counts must not read canonical columns');
  assert(plans[2].some(detail => detail.includes(performanceIndexName)), 'source and namespace counts retain covered filtering');
  assert(plans[3].some(detail => detail.includes('memory_tags')), 'tag candidates retain indexed filtering');
  if (!analyzed) assert(plans[4][0].includes('SCAN memories_fts'), 'text counts retain FTS-first candidate selection');
  assert.deepEqual(hinted, [true, true, true, false, false, false, false, false, false]);
  assert.deepEqual(readFileSync(path), before);
});

for (const analyzed of [false, true]) for (const mixedLegacy of [false, true]) test(`kind/scope/score counts avoid non-covering recency scans ${analyzed ? 'with' : 'without'} statistics (${mixedLegacy ? 'v2 coexistence' : 'current only'})`, async (t) => {
  const { path, raw } = await indexlessStore(t);
  const writer = open(path, { create: false });
  const [template] = writer.export();
  writer.remove({ id: template.id, mode: 'purge' });
  const records = Array.from({ length: 1000 }, (_, index) => ({ ...template,
    id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    kind: index % 4 ? 'note' : 'decision', scope: index % 2 ? 'global' : 'project',
    importance: (index % 4) / 4, confidence: (index % 4) / 4,
  }));
  writer.import(records);
  writer.close();
  if (mixedLegacy) raw.exec(`CREATE INDEX ${sourcePerformanceIndexName} ON memories(${performanceIndexDefinitions.find(([name]) => name === sourcePerformanceIndexName)[1]}) WHERE removed_at IS NULL`);
  if (analyzed) raw.exec('ANALYZE memories');
  const reader = open(path, { readOnly: true });
  t.after(() => reader.close());
  const before = readFileSync(path);
  const rootpage = raw.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'memories'").get().rootpage;
  const prepare = DatabaseSync.prototype.prepare;
  const canonicalReads = [], plans = [];
  DatabaseSync.prototype.prepare = function (sql) {
    const statement = prepare.call(this, sql);
    if (sql.startsWith('SELECT COUNT(*) AS total FROM memories m')) {
      const get = statement.get, db = this;
      statement.get = function (...args) {
        const program = prepare.call(db, 'EXPLAIN ' + sql).all(...args);
        const cursors = new Set(program.filter(row => row.opcode === 'OpenRead' && row.p2 === rootpage && row.p3 === 0).map(row => row.p1));
        canonicalReads.push(program.some(row => row.opcode === 'Column' && cursors.has(row.p1)));
        plans.push(prepare.call(db, 'EXPLAIN QUERY PLAN ' + sql).all(...args).map(row => row.detail));
        return get.apply(this, args);
      };
    }
    return statement;
  };
  try {
    for (const [selector, total] of [[{ kind: 'decision' }, 250], [{ scope: 'global' }, 500], [{ importance: { gte: 0.75 } }, 250], [{ confidence: { gte: 0.5 } }, 500]]) {
      const result = reader.retrieve(selector);
      assert.equal(result.total, total);
      assert.equal(result.items.length, 20);
    }
  } finally { DatabaseSync.prototype.prepare = prepare; }
  assert.equal(canonicalReads.length, 4);
  canonicalReads.forEach((reads, index) => {
    if (reads) assert(!plans[index].some(detail => performanceIndexDefinitions.some(([name]) => detail.toLowerCase().includes(name))), 'a sequential table scan is allowed, but not canonical lookups through a recency index');
  });
  assert.deepEqual(readFileSync(path), before);
});

test('newly covered counts preserve selective user-index plans with source filters', async (t) => {
  const { path, raw } = await indexlessStore(t);
  const writer = open(path, { create: false });
  const [template] = writer.export();
  const records = Array.from({ length: 1000 }, (_, index) => ({ ...template,
    id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    kind: index ? 'note' : 'instruction', metadata: { source: 'pi' },
  }));
  writer.import(records);
  writer.close();
  raw.exec('CREATE INDEX selective_kind ON memories(kind); ANALYZE memories');
  const reader = open(path, { readOnly: true });
  t.after(() => reader.close());
  const before = readFileSync(path);
  const prepare = DatabaseSync.prototype.prepare;
  const plans = [];
  DatabaseSync.prototype.prepare = function (sql) {
    const statement = prepare.call(this, sql);
    if (sql.startsWith('SELECT COUNT(*) AS total FROM memories m')) {
      const get = statement.get, db = this;
      statement.get = function (...args) {
        plans.push(prepare.call(db, 'EXPLAIN QUERY PLAN ' + sql).all(...args).map(row => row.detail));
        return get.apply(this, args);
      };
    }
    return statement;
  };
  try {
    assert.equal(reader.retrieve({ kind: 'instruction' }).total, 1);
    assert.equal(reader.retrieve({ kind: 'instruction', source: 'pi' }).total, 1);
  } finally { DatabaseSync.prototype.prepare = prepare; }
  assert(plans.every(plan => plan.some(detail => detail.includes('selective_kind'))));
  assert.deepEqual(readFileSync(path), before);
});

test('recency ordering preserves full-range UTC milliseconds and UUID ties', async (t) => {
  const { path, raw } = await indexlessStore(t);
  const writer = open(path, { create: false });
  const [template] = writer.export();
  writer.remove({ id: template.id, mode: 'purge' });
  const dates = ['0000-01-01T00:00:00.000Z', '0000-01-01T00:00:00.001Z', '0001-01-01T00:00:00.000Z',
    '1582-10-15T00:00:00.001Z', '1900-01-01T00:00:00.999Z', '1969-12-31T23:59:59.999Z',
    '1970-01-01T00:00:00.000Z', '1970-01-01T00:00:00.001Z', '2038-01-19T03:14:07.999Z',
    '9999-12-31T23:59:59.997Z', '9999-12-31T23:59:59.998Z', '9999-12-31T23:59:59.999Z'];
  const records = dates.flatMap((date, index) => [1, 0].map(tie => ({ ...template,
    id: `10000000-0000-4000-8000-${String(index * 2 + tie + 1).padStart(12, '0')}`,
    created_at: '0000-01-01T00:00:00.000Z', updated_at: date,
  })));
  writer.import(records);
  writer.close();
  const expected = [...records].sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id));
  const reader = open(path, { readOnly: true });
  t.after(() => reader.close());
  assert.deepEqual(reader.retrieve({ limit: 100 }).items, expected);
  assert.equal(reader.verify().ok, true);
  const epochs = dates.map(date => raw.prepare("SELECT unixepoch(?, 'subsec') AS value").get(date).value);
  assert(epochs.every(value => typeof value === 'number'));
  assert(epochs.every((value, index) => !index || value > epochs[index - 1]), 'adjacent canonical milliseconds must remain distinct and ordered');
});

for (const [name] of performanceIndexDefinitions) {
  test(`case-variant ${name} remains readable and writable without duplicate installation`, async (t) => {
    const { path, raw, records } = await indexlessStore(t);
    for (const [other, definition] of performanceIndexDefinitions) {
      raw.exec(`CREATE INDEX ${other === name ? other.toUpperCase() : other} ON memories(${definition}) WHERE removed_at IS NULL`);
    }
    const before = readFileSync(path);
    const reader = open(path, { readOnly: true });
    try {
      assert.equal(reader.verify().ok, true);
      assert.deepEqual(reader.export(), records);
    } finally { reader.close(); }
    assert.deepEqual(readFileSync(path), before);
    const rootpage = raw.prepare('SELECT rootpage FROM sqlite_master WHERE name = ? COLLATE NOCASE').get(performanceIndexName).rootpage;
    const writer = open(path, { create: false });
    try {
      assert.equal(writer.verify().ok, true);
      assert.deepEqual(writer.export(), records);
      assert.equal(raw.prepare('SELECT COUNT(*) AS count FROM sqlite_master WHERE name = ? COLLATE NOCASE').get(performanceIndexName).count, 1);
      for (const [legacy] of performanceIndexDefinitions.slice(0, -1)) assert.equal(raw.prepare('SELECT 1 FROM sqlite_master WHERE name = ? COLLATE NOCASE').get(legacy), undefined);
      assert.equal(raw.prepare('SELECT rootpage FROM sqlite_master WHERE name = ? COLLATE NOCASE').get(performanceIndexName).rootpage, rootpage);
    } finally { writer.close(); }
  });

  test(`case-variant ${name} conflicts are reported without replacement or blocking writable opens`, async (t) => {
    const { path, raw, records } = await indexlessStore(t);
    for (const [other, definition] of performanceIndexDefinitions) {
      raw.exec(`CREATE INDEX ${other === name ? other.toUpperCase() : other} ON memories(${other === name ? 'namespace' : definition}) WHERE removed_at IS NULL`);
    }
    const before = readFileSync(path);
    const expected = [{ code: 'performance_index', count: 1, ids: [name] }];
    const reader = open(path, { readOnly: true });
    try { assert.deepEqual(reader.verify().issues, expected); }
    finally { reader.close(); }
    assert.deepEqual(readFileSync(path), before);
    const writer = open(path, { create: false });
    try {
      assert.deepEqual(writer.verify().issues, expected);
      assert.deepEqual(writer.export(), records);
    } finally { writer.close(); }
    assert.deepEqual(readFileSync(path), before);
  });
}

test('quoted case-variant optional-index identifiers remain equivalent', async (t) => {
  const { path, raw, records } = await indexlessStore(t);
  for (const [name, columns] of performanceIndexDefinitions) {
    const quoted = columns.replace(/\b(metadata|updated_at|id|expires_at|namespace|kind|scope|importance|confidence)\b/g, '"$1"');
    raw.exec(`CREATE INDEX "${name.toUpperCase()}" ON "memories"(${quoted}) WHERE removed_at IS NULL`);
  }
  const before = readFileSync(path);
  for (const readOnly of [true, false]) {
    const store = open(path, { readOnly, create: false });
    try { assert.equal(store.verify().ok, true); assert.deepEqual(store.export(), records); }
    finally { store.close(); }
    if (readOnly) assert.deepEqual(readFileSync(path), before);
  }
  assert.equal(raw.prepare('SELECT 1 FROM sqlite_master WHERE name = ? COLLATE NOCASE').get(legacyPerformanceIndexName), undefined);
  assert(raw.prepare('SELECT 1 FROM sqlite_master WHERE name = ? COLLATE NOCASE').get(performanceIndexName));
});

test('indexed and FTS source filters preserve JSON value types, case, trimming and metadata patches', async (t) => {
  const { path, raw } = await indexlessStore(t);
  const store = open(path, { create: false });
  t.after(() => store.close());
  const values = ['pi', 'PI', ' pi ', 1, true, null, { agent: 'pi' }, ['pi']];
  const memories = values.map(source => store.retain({ content: 'Typed source target', metadata: { source } }));
  for (const source of ['pi', ' pi ', 'PI', '1', 'true', 'null', '{"agent":"pi"}', '["pi"]', 'missing']) {
    const expected = raw.prepare("SELECT id FROM memories WHERE removed_at IS NULL AND json_extract(metadata, '$.source') = ? ORDER BY id").all(source.trim()).map(row => row.id);
    for (const query of [undefined, '"Typed source target"']) {
      const result = store.retrieve({ source, query, order_by: 'id' });
      assert.equal(result.total, expected.length);
      assert.deepEqual(result.items.map(row => row.id), expected);
    }
  }
  store.retain({ id: memories[0].id, metadata: { source: 'claude-code' } });
  assert.equal(store.retrieve({ source: 'pi' }).total, 0);
  assert.equal(store.retrieve({ source: 'claude-code' }).total, 1);
  store.remove({ id: memories[0].id });
  assert.equal(store.retrieve({ source: 'claude-code' }).total, 0);
  store.retain({ id: memories[0].id });
  assert.equal(store.retrieve({ source: 'claude-code' }).total, 1);
  assert.equal(store.verify().ok, true);
});

test('source index installation preserves malformed-metadata verification', async (t) => {
  const { path, raw, records } = await indexlessStore(t);
  raw.exec("UPDATE memories SET metadata = 'not-json'");
  const writer = open(path, { create: false });
  try {
    assert.deepEqual(writer.verify().issues, [{ code: 'memory_field', count: 1, ids: [records[0].id] }]);
    assert(raw.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(performanceIndexName));
  } finally { writer.close(); }
});

test('source index verification preserves case-sensitive JSON-path literals', async (t) => {
  const { path, raw } = await indexlessStore(t);
  raw.exec(`CREATE INDEX ${performanceIndexName} ON memories(${performanceIndexDefinitions.at(-1)[1].replace("'$.source'", "'$.SOURCE'")}) WHERE removed_at IS NULL`);
  const reader = open(path, { readOnly: true });
  try { assert.deepEqual(reader.verify().issues, [{ code: 'performance_index', count: 1, ids: [performanceIndexName] }]); }
  finally { reader.close(); }
});

test('a conflicting current index created before lock acquisition preserves both legacy indexes', async (t) => {
  const { path, raw, records } = await indexlessStore(t);
  for (const [name, columns] of performanceIndexDefinitions.slice(0, -1)) raw.exec(`CREATE INDEX ${name} ON memories(${columns}) WHERE removed_at IS NULL`);
  const writer = afterSqlRead(
    sql => sql.startsWith('SELECT name, type, sql FROM sqlite_master'),
    () => raw.exec(`CREATE INDEX ${performanceIndexName} ON memories(namespace)`),
    () => open(path, { create: false }),
  );
  t.after(() => writer.close());
  assert.deepEqual(writer.export(), records);
  assert.deepEqual(writer.verify().issues, [{ code: 'performance_index', count: 1, ids: [performanceIndexName] }]);
  for (const [name] of performanceIndexDefinitions) assert(raw.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(name));
});

test('concurrent writable opens recheck optional-index installation after acquiring the write lock', { timeout: 15000 }, async (t) => {
  const { path } = await indexlessStore(t);
  const gate = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  let ready = 0;
  const workers = Array.from({ length: 2 }, () => new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    (async () => {
      const { DatabaseSync } = await import('node:sqlite');
      const { open } = await import(workerData.core);
      const prepare = DatabaseSync.prototype.prepare;
      let held = false;
      DatabaseSync.prototype.prepare = function(sql) {
        const statement = prepare.call(this, sql);
        const all = statement.all;
        statement.all = function(...args) {
          const result = all.apply(this, args);
          if (!held && args.includes(workerData.index) && !result.some(row => row.name?.toLowerCase() === workerData.index)) {
            held = true;
            parentPort.postMessage('ready');
            if (Atomics.wait(new Int32Array(workerData.gate), 0, 0, 10000) === 'timed-out') throw new Error('Index coordination timed out');
          }
          return result;
        };
        return statement;
      };
      const store = open(workerData.path, { create: false });
      store.close();
      parentPort.postMessage('done');
    })().catch(error => { throw error; });
  `, { eval: true, workerData: { core: new URL('../src/index.js', import.meta.url).href, path, index: performanceIndexName, gate } }));
  t.after(() => { Atomics.store(new Int32Array(gate), 0, 1); Atomics.notify(new Int32Array(gate), 0); return Promise.all(workers.map(worker => worker.terminate())); });
  await Promise.all(workers.map(worker => new Promise((resolve, reject) => {
    let done = false;
    worker.on('message', message => {
      if (message === 'ready' && ++ready === workers.length) {
        Atomics.store(new Int32Array(gate), 0, 1);
        Atomics.notify(new Int32Array(gate), 0);
      }
      if (message === 'done') done = true;
    });
    worker.once('error', reject);
    worker.once('exit', code => code === 0 && done ? resolve() : reject(new Error(`Index worker exited ${code} before completing`)));
  })));
  assert.equal(ready, 2);
});

test('open rejects a database created by a newer schema', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-schema-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  store.close();
  const db = new DatabaseSync(path);
  db.prepare("UPDATE nmnm_meta SET value = '2' WHERE key = 'schema_version'").run();
  db.close();

  assert.throws(() => open(path), /newer than this version of nanomneme/);
});

test('open rejects an existing unversioned database', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-unversioned-'));
  const path = join(directory, 'memory.db');
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE memories (id TEXT PRIMARY KEY) STRICT');
  db.close();

  assert.throws(() => open(path), /not a versioned nanomneme database/);
});

for (const readOnly of [false, true]) for (const mutation of ['content', 'remove', 'insert']) {
  test(`verify refreshes cached FTS after another writer's ${mutation} (${readOnly ? 'read-only' : 'writable'} reader)`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'nmnm-verify-cached-fts-'));
    const path = join(directory, 'memory.db');
    const writer = open(path);
    const memory = writer.retain({ content: 'Original cached SQLite content' });
    const reader = open(path, { readOnly });
    t.after(() => { reader.close(); writer.close(); rmSync(directory, { recursive: true, force: true }); });
    assert.equal(reader.retrieve({ query: 'SQLite' }).total, 1);
    assert.equal(reader.verify().ok, true);
    if (mutation === 'content') writer.retain({ id: memory.id, content: 'Changed cached SQLite content' });
    else if (mutation === 'remove') writer.remove({ id: memory.id });
    else writer.retain({ content: 'Additional SQLite content' });
    const before = readFileSync(path);
    const files = readdirSync(directory);
    assert.deepEqual(reader.verify(), { ok: true, schema_version: 1, issues: [] });
    assert.deepEqual(readFileSync(path), before, 'verification must not write or repair FTS');
    assert.deepEqual(readdirSync(directory), files);
    assert.deepEqual(reader.retrieve({ query: 'SQLite' }), writer.retrieve({ query: 'SQLite' }));
  });
}

test('verify keeps the FTS refresh and integrity check in one WAL snapshot', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-verify-fts-snapshot-'));
  const path = join(directory, 'memory.db');
  const writer = open(path);
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA journal_mode = WAL');
  const memory = writer.retain({ content: 'Original snapshot SQLite content' });
  const reader = open(path, { readOnly: true });
  t.after(() => { reader.close(); raw.close(); writer.close(); rmSync(directory, { recursive: true, force: true }); });
  reader.retrieve({ query: 'SQLite' });
  const result = afterSqlRead(
    sql => sql === 'SELECT rowid FROM memories_fts LIMIT 1',
    () => writer.retain({ id: memory.id, content: 'Changed snapshot SQLite content' }),
    () => reader.verify(),
  );
  assert.deepEqual(result, { ok: true, schema_version: 1, issues: [] });
  assert.equal(reader.verify().ok, true);
  assert.equal(reader.retrieve({ query: 'Changed' }).total, 1);
});

for (const condition of ['id > 10', 'id = 10']) test(`verify still reports corrupt FTS blocks (${condition}) without repairing`, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-verify-fts-corrupt-'));
  const path = join(directory, 'memory.db');
  const writer = open(path);
  writer.retain({ content: 'Searchable SQLite corruption target' });
  const reader = open(path, { readOnly: true });
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); reader.close(); writer.close(); rmSync(directory, { recursive: true, force: true }); });
  reader.retrieve({ query: 'SQLite' });
  raw.enableDefensive?.(false);
  assert(raw.prepare(`UPDATE memories_fts_data SET block = zeroblob(length(block)) WHERE ${condition}`).run().changes > 0);
  const before = readFileSync(path);
  assert.deepEqual(reader.verify().issues, [{ code: 'sqlite_integrity', count: 1, ids: [] }]);
  const fresh = open(path, { readOnly: true });
  try { assert.equal(fresh.verify().ok, false); } finally { fresh.close(); }
  assert.deepEqual(readFileSync(path), before);
});

test('verify still reports a damaged ordinary SQLite index', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-verify-index-corrupt-'));
  const path = join(directory, 'memory.db');
  const writer = open(path);
  writer.retain({ content: 'SQLite secondary index target' });
  writer.close();
  const raw = new DatabaseSync(path);
  raw.enableDefensive?.(false);
  raw.exec('CREATE INDEX damaged_index ON memories(content); PRAGMA writable_schema = ON');
  raw.prepare('UPDATE sqlite_master SET sql = ? WHERE name = ?').run('CREATE INDEX damaged_index ON memories(kind)', 'damaged_index');
  raw.close();
  const reader = open(path, { readOnly: true });
  t.after(() => { reader.close(); rmSync(directory, { recursive: true, force: true }); });
  const before = readFileSync(path);
  assert(reader.verify().issues.some(issue => issue.code === 'sqlite_integrity'));
  assert.deepEqual(readFileSync(path), before);
});

test('verify reports a healthy database without modifying it', async (t) => {
  const store = await createStore(t);
  const memory = store.retain({ content: 'Verify target', tags: ['integrity'] });

  assert.deepEqual(store.verify(), { ok: true, schema_version: 1, issues: [] });
  assert.equal(store.recall({ id: memory.id }).id, memory.id);
});

test('verify reports field, tag, and FTS defects without repairing them', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-verify-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => store.close());
  const active = store.retain({ content: 'Original FTS content' });
  const removed = store.retain({ content: 'Soft removed FTS content' });
  store.remove({ id: removed.id });
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys = OFF');
  db.prepare("UPDATE memories SET content = ?, kind = ? WHERE id = ?").run('Changed canonical content', 'summary', active.id);
  db.prepare('INSERT INTO memory_tags(memory_id, tag) VALUES (?, ?)').run(active.id, 'Invalid Tag');
  const removedRow = db.prepare('SELECT rowid FROM memories WHERE id = ?').get(removed.id);
  db.prepare('INSERT INTO memories_fts(rowid, content) VALUES (?, ?)').run(removedRow.rowid, 'Soft removed FTS content');
  db.prepare('INSERT INTO memories_fts(rowid, content) VALUES (?, ?)').run(9999, 'Orphan FTS content');

  const result = store.verify();
  assert.equal(result.ok, false);
  assert.deepEqual(result.issues.map(({ code }) => code), ['fts_mismatch', 'fts_orphan', 'fts_removed', 'memory_field', 'tag_field']);
  assert.equal(db.prepare('SELECT content FROM memories_fts WHERE rowid = ?').get(removedRow.rowid).content, 'Soft removed FTS content');
});

test('verify rejects stored fields and tags that require canonical normalization', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-verify-canonical-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const memory = store.retain({ content: 'Canonical text' });
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });
  for (const [field, value] of [['id', memory.id], ['content', memory.content], ['kind', memory.kind], ['scope', memory.scope], ['namespace', memory.namespace]]) {
    raw.prepare(`UPDATE memories SET ${field} = ? WHERE id = ?`).run(` ${value} `, memory.id);
    if (field === 'content') store.rebuildFts();
    const before = readFileSync(path);
    assert.deepEqual(store.verify().issues, [{ code: 'memory_field', count: 1, ids: [field === 'id' ? ` ${value} ` : memory.id] }], field);
    assert.deepEqual(readFileSync(path), before, 'verification must not repair records');
    raw.prepare(`UPDATE memories SET ${field} = ?`).run(value);
    if (field === 'content') store.rebuildFts();
  }
  raw.prepare('INSERT INTO memory_tags(memory_id, tag) VALUES (?, ?)').run(memory.id, ' padded-tag ');
  assert.deepEqual(store.verify().issues, [{ code: 'tag_field', count: 1, ids: [memory.id] }]);
  assert.equal(raw.prepare('SELECT tag FROM memory_tags').get().tag, ' padded-tag ');
  raw.prepare('DELETE FROM memory_tags').run();
  assert.equal(store.verify().ok, true);
});

test('verify requires an FTS5 virtual table rather than a same-named table', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-verify-schema-'));
  const path = join(directory, 'memory.db');
  const initial = open(path);
  initial.close();
  const db = new DatabaseSync(path);
  db.exec('DROP TABLE memories_fts; CREATE TABLE memories_fts (content TEXT NOT NULL) STRICT');
  db.close();
  const store = open(path);
  t.after(() => store.close());

  assert.equal(store.verify().issues.find(({ code }) => code === 'schema_fts').ids[0], 'memories_fts');
});

test('verify reports unexpected schema columns', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-verify-extra-column-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => store.close());
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec('ALTER TABLE memories ADD COLUMN extra TEXT');

  assert.deepEqual(store.verify().issues, [
    { code: 'schema_columns', count: 1, ids: ['memories'] },
  ]);
});

test('public memory results omit unexpected database columns', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-canonical-results-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => store.close());
  const memory = store.retain({ content: 'Canonical result target' });
  const db = new DatabaseSync(path);
  db.exec('ALTER TABLE memories ADD COLUMN extra TEXT');
  db.prepare('UPDATE memories SET extra = ? WHERE id = ?').run('must not leak', memory.id);
  db.close();
  const fields = [
    'confidence', 'content', 'created_at', 'expires_at', 'id', 'importance', 'kind',
    'metadata', 'namespace', 'removed_at', 'scope', 'tags', 'updated_at',
  ];

  assert.deepEqual(Object.keys(store.recall({ id: memory.id })).sort(), fields);
  assert.deepEqual(Object.keys(store.retrieve({}).items[0]).sort(), fields);
});

test('export remains importable with unexpected database columns', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-canonical-export-'));
  const sourcePath = join(directory, 'source.db');
  const source = open(sourcePath);
  t.after(() => source.close());
  const memory = source.retain({ content: 'Canonical export target' });
  const db = new DatabaseSync(sourcePath);
  db.exec('ALTER TABLE memories ADD COLUMN extra TEXT');
  db.prepare('UPDATE memories SET extra = ? WHERE id = ?').run('must not export', memory.id);
  db.close();
  assert.equal(source.verify().ok, false);
  const records = source.export();
  const target = open(join(directory, 'target.db'));
  t.after(() => target.close());

  assert.equal(Object.hasOwn(records[0], 'extra'), false);
  assert.deepEqual(target.import(records), { imported: 1 });
  assert.equal(target.recall({ id: memory.id }).id, memory.id);
});

test('verify reports unusable table columns without throwing', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-verify-unusable-columns-'));
  const path = join(directory, 'memory.db');
  const initial = open(path);
  initial.close();
  const db = new DatabaseSync(path);
  db.exec('DROP TABLE memories_fts; CREATE TABLE memories_fts (wrong TEXT) STRICT');
  db.close();
  const store = open(path);
  t.after(() => store.close());

  assert.deepEqual(store.verify().issues, [
    { code: 'schema_columns', count: 1, ids: ['memories_fts'] },
    { code: 'schema_fts', count: 1, ids: ['memories_fts'] },
  ]);
});

test('export preserves canonical records, including expired and soft-removed memories', async (t) => {
  const store = await createStore(t);
  const active = store.retain({ content: 'Active export target', metadata: { source: 'test' }, tags: ['portable'] });
  const removed = store.retain({ content: 'Removed export target', tags: ['portable'] });
  store.remove({ id: removed.id });
  const expired = store.retain({ content: 'Expired export target', expires_at: '2000-01-01T00:00:00.000Z' });

  const records = store.export();
  assert.deepEqual(records.map(({ id }) => id), [active.id, expired.id, removed.id].sort());
  assert.equal(records.find(({ id }) => id === active.id).metadata.source, 'test');
  assert.equal(Object.hasOwn(records[0], 'score'), false);
  assert.equal(records.find(({ id }) => id === removed.id).removed_at != null, true);
});

test('import round-trips records and rejects conflicts atomically', async (t) => {
  const source = await createStore(t);
  const memory = source.retain({ content: 'Portable memory', tags: ['portable'], metadata: { source: 'test' } });
  const records = source.export();
  const target = await createStore(t);

  assert.deepEqual(target.import(records), { imported: 1 });
  assert.deepEqual(target.recall({ id: memory.id }), memory);
  assert.throws(() => target.import([
    records[0],
    { ...records[0], id: '11111111-1111-4111-8111-111111111111' },
  ]), /already exists/);
  assert.equal(target.retrieve({}).total, 1);
});

test('import rejects fields outside the canonical record', async (t) => {
  const source = await createStore(t);
  const target = await createStore(t);
  source.retain({ content: 'Unknown field target' });
  const [record] = source.export();

  assert.throws(() => target.import([{ ...record, score: 0 }]), /unknown field score/);
  assert.equal(target.export().length, 0);
});

test('import rejects values that require canonical normalization', async (t) => {
  const source = await createStore(t);
  const target = await createStore(t);
  source.retain({ content: 'Canonical import target', tags: ['alpha', 'beta'] });
  const [record] = source.export();

  for (const [field, value] of [
    ['id', ` ${record.id}`],
    ['content', ` ${record.content}`],
    ['kind', ` ${record.kind}`],
    ['scope', ` ${record.scope}`],
    ['namespace', ` ${record.namespace}`],
    ['tags', ['beta', 'alpha']],
  ]) {
    assert.throws(() => target.import([{ ...record, [field]: value }]), new RegExp(field));
  }
  assert.equal(target.export().length, 0);
});

test('import rejects updated_at earlier than created_at', async (t) => {
  const source = await createStore(t);
  const target = await createStore(t);
  const memory = source.retain({ content: 'Timestamp order target' });

  assert.throws(() => target.import([{
    ...memory,
    created_at: '2026-09-06T01:00:00.000Z',
    updated_at: '2026-09-06T00:00:00.000Z',
  }]), /updated_at must not precede created_at/);
  assert.equal(target.export().length, 0);
});

test('rebuildFts repairs derived rows without changing canonical memories', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-rebuild-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => store.close());
  const first = store.retain({ content: 'First rebuild target' });
  const second = store.retain({ content: 'Second rebuild target' });
  const db = new DatabaseSync(path);
  db.prepare('DELETE FROM memories_fts WHERE rowid = (SELECT rowid FROM memories WHERE id = ?)').run(first.id);
  db.prepare('INSERT INTO memories_fts(rowid, content) VALUES (?, ?)').run(9999, 'Orphan rebuild row');
  db.close();
  assert.deepEqual(store.rebuildFts(), { mode: 'rebuild-fts', rebuilt: 2 });
  assert.equal(store.verify().ok, true);
  assert.equal(store.recall({ id: first.id }).content, 'First rebuild target');
});

function captureSql(work) {
  const prepare = DatabaseSync.prototype.prepare;
  const statements = [];
  DatabaseSync.prototype.prepare = function (sql) {
    const statement = prepare.call(this, sql);
    for (const method of ['get', 'all', 'run']) {
      const execute = statement[method];
      statement[method] = function (...args) {
        statements.push(sql);
        return execute.apply(this, args);
      };
    }
    return statement;
  };
  try { return { result: work(), statements }; }
  finally { DatabaseSync.prototype.prepare = prepare; }
}

function derivedWrites(statements) {
  return statements.filter(sql => /^(DELETE FROM|INSERT INTO) (memory_tags|memories_fts)(\s|\()/.test(sql));
}

test('unchanged content and normalized tags avoid derived writes while patches advance timestamps', async (t) => {
  const store = await createStore(t);
  let memory = store.retain({ content: 'Unchanged SQLite target', tags: ['alpha', 'beta'], metadata: { source: 'pi' } });
  for (const patch of [
    { importance: 0.9 }, { confidence: 0.4 }, { metadata: { source: 'codex' } },
    { expires_at: '9999-01-01T00:00:00.000Z' }, { kind: 'decision' }, { namespace: 'selected' },
    { tags: ['beta', 'alpha', 'alpha'] }, { content: '  Unchanged SQLite target  ' }, {},
  ]) {
    const { result, statements } = captureSql(() => store.retain({ id: memory.id, ...patch }));
    assert.deepEqual(derivedWrites(statements), [], JSON.stringify(patch));
    assert(result.updated_at > memory.updated_at);
    assert.equal(result.created_at, memory.created_at);
    assert.equal(result.content, memory.content);
    assert.deepEqual(result.tags, ['alpha', 'beta']);
    memory = result;
  }
  assert.equal(store.retrieve({ query: 'SQLite' }).total, 1);
  assert.equal(store.verify().ok, true);
});

test('changed tags and content synchronize independently and restores reindex even expired records', async (t) => {
  const store = await createStore(t);
  const memory = store.retain({ content: 'Original indexed target', tags: ['original'] });
  const changedTags = captureSql(() => store.retain({ id: memory.id, tags: ['changed'] }));
  assert.equal(derivedWrites(changedTags.statements).filter(sql => sql.includes('memory_tags')).length, 2);
  assert.equal(derivedWrites(changedTags.statements).filter(sql => sql.includes('memories_fts')).length, 0);
  const changedContent = captureSql(() => store.retain({ id: memory.id, content: 'Replacement indexed target' }));
  assert.equal(derivedWrites(changedContent.statements).filter(sql => sql.includes('memory_tags')).length, 0);
  assert.equal(derivedWrites(changedContent.statements).filter(sql => sql.includes('memories_fts')).length, 2);
  assert.equal(store.retrieve({ query: 'Original' }).total, 0);
  assert.equal(store.retrieve({ query: 'Replacement' }).total, 1);
  store.remove({ id: memory.id });
  const restored = captureSql(() => store.retain({ id: memory.id, expires_at: '2000-01-01T00:00:00.000Z' }));
  assert.equal(derivedWrites(restored.statements).filter(sql => sql.includes('memory_tags')).length, 0);
  assert.equal(derivedWrites(restored.statements).filter(sql => sql.includes('memories_fts')).length, 2);
  assert.deepEqual(restored.result.tags, ['changed']);
  assert.equal(store.retrieve({ query: 'Replacement' }).total, 0);
  assert.equal(store.retrieve({ query: 'Replacement', expires: 'expired' }).total, 1);
  assert.equal(store.verify().ok, true);
});

test('multi-row hydration preserves canonical exports, sorted tags, scores, and empty results', () => {
  const store = open(':memory:');
  try {
    assert.deepEqual(store.export(), []);
    assert.deepEqual(store.retrieve(), { total: 0, items: [] });
    const template = store.retain({ content: 'Hydration SQLite target', metadata: { source: 'fixture', nested: { valid: true } } });
    store.remove({ id: template.id, mode: 'purge' });
    const records = Array.from({ length: 1201 }, (_, index) => ({ ...template,
      id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      tags: index % 2 ? ['alpha', 'beta'] : [],
      expires_at: index % 3 ? null : '2000-01-01T00:00:00.000Z',
      removed_at: index % 7 ? null : template.updated_at,
    }));
    store.import(records);
    assert.deepEqual(store.export(), records);
    const expected = records.filter(record => record.removed_at === null).slice(0, 1000);
    assert.deepEqual(store.retrieve({ expires: 'any', order_by: 'id', limit: 1000 }).items, expected);
    const searched = store.retrieve({ query: 'SQLite', expires: 'any', order_by: 'id', limit: 1000 });
    assert(searched.items.every(record => Number.isFinite(record.score)));
    assert.deepEqual(searched.items.map(({ score, ...record }) => record), expected);
    assert.deepEqual(store.retrieve({ namespace: 'missing' }), { total: 0, items: [] });
    assert.equal(store.verify().ok, true);
  } finally { store.close(); }
});

test('batched export keeps one snapshot when tags change between hydration batches', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-batch-snapshot-'));
  const path = join(directory, 'memory.db');
  const reader = open(path);
  const writer = open(path);
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA journal_mode = WAL');
  t.after(() => { raw.close(); writer.close(); reader.close(); });
  const template = writer.retain({ content: 'Batch snapshot', tags: ['before'] });
  writer.remove({ id: template.id, mode: 'purge' });
  const records = Array.from({ length: 1001 }, (_, index) => ({ ...template,
    id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  }));
  writer.import(records);
  const exported = afterSqlRead(
    sql => sql.includes('FROM memory_tags WHERE memory_id'),
    () => writer.retain({ id: records.at(-1).id, tags: ['after'] }),
    () => reader.export(),
  );
  assert.deepEqual(exported, records);
  assert.deepEqual(writer.recall({ id: records.at(-1).id }).tags, ['after']);
});

test('retrieval and large exports hydrate tags with bounded batches instead of per-row queries', () => {
  const store = open(':memory:');
  try {
    const template = store.retain({ content: 'Batch target', tags: ['alpha', 'beta'] });
    store.remove({ id: template.id, mode: 'purge' });
    const records = Array.from({ length: 1201 }, (_, index) => ({ ...template,
      id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    }));
    store.import(records);
    for (const [work, expected] of [
      [() => store.export(), records],
      [() => store.retrieve({ order_by: 'id', limit: 1000 }).items, records.slice(0, 1000)],
    ]) {
      const { result, statements } = captureSql(work);
      assert.deepEqual(result, expected);
      const tagQueries = statements.filter(sql => /^SELECT .*FROM memory_tags\b/.test(sql));
      assert(tagQueries.length <= 3, `${tagQueries.length} tag queries for ${result.length} records`);
      assert(tagQueries.every(sql => (sql.match(/\?/g) ?? []).length <= 500));
    }
    const empty = captureSql(() => store.retrieve({ namespace: 'missing' }));
    assert(!empty.statements.some(sql => sql.includes('FROM memory_tags')));
  } finally { store.close(); }
});

test('retain creates an active memory that recall returns', async (t) => {
  const store = await createStore(t);

  const memory = store.retain({
    content: 'Use SQLite as the embedded store.',
    kind: 'decision',
    tags: ['architecture', 'storage'],
    metadata: { source: 'test' },
  });

  assert.match(memory.id, /^[0-9a-f-]{36}$/i);
  assert.equal(memory.content, 'Use SQLite as the embedded store.');
  assert.equal(memory.kind, 'decision');
  assert.equal(memory.scope, 'project');
  assert.deepEqual(memory.tags, ['architecture', 'storage']);
  assert.deepEqual(memory.metadata, { source: 'test' });
  assert.deepEqual(store.recall({ id: memory.id }), memory);
});

test('retain patches only an existing explicit id', async (t) => {
  const store = await createStore(t);
  const created = store.retain({ content: 'Old decision', tags: ['old'] });
  const updated = store.retain({
    id: created.id,
    content: 'New decision',
    importance: 0.9,
    tags: ['architecture'],
  });

  assert.equal(updated.id, created.id);
  assert.equal(updated.content, 'New decision');
  assert.equal(updated.importance, 0.9);
  assert.deepEqual(updated.tags, ['architecture']);
  assert.throws(
    () => store.retain({ id: '00000000-0000-4000-8000-000000000000', content: 'No target' }),
    /does not exist/,
  );
});

test('retrieve combines FTS, field filters, and all requested tags', async (t) => {
  const store = await createStore(t);
  const sqlite = store.retain({
    content: 'SQLite is the embedded storage engine.',
    kind: 'decision',
    namespace: 'nanomneme',
    tags: ['architecture', 'storage'],
  });
  store.retain({
    content: 'DuckDB supports analytical workloads.',
    kind: 'fact',
    namespace: 'nanomneme',
    tags: ['storage'],
  });

  const result = store.retrieve({
    query: 'SQLite storage',
    kind: 'decision',
    namespace: 'nanomneme',
    tags: ['architecture', 'storage'],
  });

  assert.equal(result.total, 1);
  assert.equal(result.items[0].id, sqlite.id);
  assert.equal(typeof result.items[0].score, 'number');
});

test('retrieve treats hyphenated query terms as literal phrases', async (t) => {
  const store = await createStore(t);
  const both = store.retain({ content: 'pi-adapter trust-store combined' });
  const piOnly = store.retain({ content: 'pi-adapter only' });
  const trustOnly = store.retain({ content: 'trust-store only' });

  assert.deepEqual(store.retrieve({ query: 'pi-adapter' }).items.map(({ id }) => id).sort(), [both.id, piOnly.id].sort());
  assert.deepEqual(store.retrieve({ query: 'pi-adapter trust-store' }).items.map(({ id }) => id), [both.id]);
  assert.deepEqual(store.retrieve({ query: 'pi-adapter OR trust-store' }).items.map(({ id }) => id).sort(), [both.id, piOnly.id, trustOnly.id].sort());
  assert.deepEqual(store.retrieve({ query: '"pi-adapter"' }).items.map(({ id }) => id).sort(), [both.id, piOnly.id].sort());
});

test('retrieve treats punctuation and identifier terms as literal phrases', async (t) => {
  const store = await createStore(t);
  const node = store.retain({ content: 'node.js runtime' });
  const version = store.retain({ content: 'released v1.2.3 patch' });
  const cpp = store.retain({ content: 'C++ language feature' });
  const hash = store.retain({ content: 'C# language feature' });
  const percent = store.retain({ content: '50% of the work' });
  const snake = store.retain({ content: 'foo_bar helper token' });

  assert.deepEqual(store.retrieve({ query: 'node.js' }).items.map(({ id }) => id), [node.id]);
  assert.deepEqual(store.retrieve({ query: 'v1.2.3' }).items.map(({ id }) => id), [version.id]);
  assert.deepEqual(store.retrieve({ query: '50%' }).items.map(({ id }) => id), [percent.id]);
  assert.deepEqual(store.retrieve({ query: 'foo_bar' }).items.map(({ id }) => id), [snake.id]);
  assert.ok(store.retrieve({ query: 'C++' }).items.some(({ id }) => id === cpp.id));
  assert.ok(store.retrieve({ query: 'C#' }).items.some(({ id }) => id === hash.id));
});

test('retrieve treats colon syntax and URLs as literal phrases', async (t) => {
  const store = await createStore(t);
  const keyValue = store.retain({ content: 'scope:project configuration entry' });
  const url = store.retain({ content: 'saved https://example.com link' });

  assert.deepEqual(store.retrieve({ query: 'scope:project' }).items.map(({ id }) => id), [keyValue.id]);
  assert.deepEqual(store.retrieve({ query: 'https://example.com' }).items.map(({ id }) => id), [url.id]);
});

test('retrieve treats leading and stray minus signs as literal text', async (t) => {
  const store = await createStore(t);
  const fooBar = store.retain({ content: 'foo bar here' });
  const scopeOnly = store.retain({ content: 'scope only' });

  assert.deepEqual(store.retrieve({ query: 'foo - bar' }).items.map(({ id }) => id), [fooBar.id]);
  assert.deepEqual(store.retrieve({ query: '-scope' }).items.map(({ id }) => id), [scopeOnly.id]);
  assert.doesNotThrow(() => store.retrieve({ query: '-' }));
  assert.deepEqual(store.retrieve({ query: '--' }), { total: 0, items: [] });
});

test('retrieve treats dangling boolean operators as literal text', async (t) => {
  const store = await createStore(t);
  const orMemory = store.retain({ content: 'the OR literal world' });
  const foo = store.retain({ content: 'foo the target' });
  const bar = store.retain({ content: 'bar the target' });

  assert.deepEqual(store.retrieve({ query: 'OR' }).items.map(({ id }) => id), [orMemory.id]);
  assert.doesNotThrow(() => store.retrieve({ query: 'OR foo' }));
  assert.doesNotThrow(() => store.retrieve({ query: 'foo OR' }));
  assert.doesNotThrow(() => store.retrieve({ query: 'NOT foo' }));
  assert.doesNotThrow(() => store.retrieve({ query: 'foo AND' }));
  assert.deepEqual(store.retrieve({ query: 'foo NOT bar' }).items.map(({ id }) => id), [foo.id]);
  assert.deepEqual(store.retrieve({ query: 'foo OR bar' }).items.map(({ id }) => id).sort(), [foo.id, bar.id].sort());
});

test('retrieve tolerates bare and dangling NEAR operators', async (t) => {
  const store = await createStore(t);
  const near = store.retain({ content: 'one near two phrase' });

  assert.deepEqual(store.retrieve({ query: 'NEAR' }).items.map(({ id }) => id), [near.id]);
  assert.doesNotThrow(() => store.retrieve({ query: 'foo NEAR' }));
  assert.doesNotThrow(() => store.retrieve({ query: 'NEAR foo' }));
});

test('retrieve tolerates unbalanced quotes without erroring', async (t) => {
  const store = await createStore(t);
  const hello = store.retain({ content: 'hello world memory' });

  assert.deepEqual(store.retrieve({ query: '"hello' }).items.map(({ id }) => id), [hello.id]);
  assert.deepEqual(store.retrieve({ query: 'hello "' }).items.map(({ id }) => id), [hello.id]);
  assert.deepEqual(store.retrieve({ query: '"' }), { total: 0, items: [] });
});

test('retrieve preserves balanced parentheses and tolerates unbalanced ones', async (t) => {
  const store = await createStore(t);
  const foo = store.retain({ content: 'foo group member' });
  const bar = store.retain({ content: 'bar group member' });

  assert.deepEqual(store.retrieve({ query: '(foo OR bar)' }).items.map(({ id }) => id).sort(), [foo.id, bar.id].sort());
  assert.deepEqual(store.retrieve({ query: '(foo' }).items.map(({ id }) => id), [foo.id]);
  assert.deepEqual(store.retrieve({ query: 'foo)' }).items.map(({ id }) => id), [foo.id]);
  assert.deepEqual(store.retrieve({ query: '()' }), { total: 0, items: [] });
});

test('retrieve treats a trailing star as a prefix and a stray star as inert', async (t) => {
  const store = await createStore(t);
  const foo = store.retain({ content: 'foo bar' });
  const football = store.retain({ content: 'football game' });
  const foosball = store.retain({ content: 'foosball rally' });

  assert.deepEqual(store.retrieve({ query: 'foo*' }).items.map(({ id }) => id).sort(), [foo.id, football.id, foosball.id].sort());
  assert.doesNotThrow(() => store.retrieve({ query: '*foo' }));
  assert.deepEqual(store.retrieve({ query: '*' }), { total: 0, items: [] });
});

test('retrieve returns no matches for punctuation-only queries', async (t) => {
  const store = await createStore(t);
  store.retain({ content: 'irrelevant memory' });

  for (const query of ['!!!', '...', '---', '*', '"', '()']) {
    assert.deepEqual(store.retrieve({ query }), { total: 0, items: [] }, query);
    assert.deepEqual(store.retrieve({ query, order_by: 'relevance' }), { total: 0, items: [] }, query);
    assert.throws(() => store.retrieve({ query, order_by: 'invalid' }), /order_by/);
  }
});

test('retrieve matches case and diacritics insensitively', async (t) => {
  const store = await createStore(t);
  const cafe = store.retain({ content: 'Café créme recipe' });

  assert.deepEqual(store.retrieve({ query: 'cafe' }).items.map(({ id }) => id), [cafe.id]);
  assert.deepEqual(store.retrieve({ query: 'CAFÉ CRÈME' }).items.map(({ id }) => id), [cafe.id]);
});

test('retrieve searches Unicode-only terms and Unicode prefixes', async (t) => {
  const store = await createStore(t);
  for (const content of ['東京', '中文', 'é', 'Привет', 'مرحبا']) store.retain({ content });
  for (const query of ['東京', '中文', 'é', 'Привет', 'مرحبا']) {
    assert.deepEqual(store.retrieve({ query }).items.map(item => item.content), [query]);
  }
  assert.deepEqual(store.retrieve({ query: '東*' }).items.map(item => item.content), ['東京']);
});

test('retrieve combines Boolean groups, adjacent groups, and consistent operator casing', async (t) => {
  const store = await createStore(t);
  for (const content of ['foo', 'bar baz', 'bar qux', 'foo baz', 'foo bar']) store.retain({ content });
  for (const [query, expected] of [
    ['foo OR (bar AND baz)', ['bar baz', 'foo', 'foo bar', 'foo baz']],
    ['foo or (bar and baz)', ['bar baz', 'foo', 'foo bar', 'foo baz']],
    ['(foo OR bar) baz', ['bar baz', 'foo baz']],
    ['foo (bar OR baz)', ['foo bar', 'foo baz']],
    ['(foo) (baz)', ['foo baz']],
    ['foo NOT (bar OR qux)', ['foo', 'foo baz']],
    ['foo NOT bar baz', ['foo', 'foo bar', 'foo baz']],
  ]) assert.deepEqual(store.retrieve({ query }).items.map(item => item.content).sort(), expected, query);
});

test('retrieve uses literal fallback for malformed expressions without broadening Boolean results', async (t) => {
  const store = await createStore(t);
  for (const content of ['foo', 'bar', 'foo OR bar literal', 'foo AND OR bar literal']) store.retain({ content });
  assert.deepEqual(store.retrieve({ query: 'foo OR (bar' }).items.map(item => item.content).sort(), ['foo AND OR bar literal', 'foo OR bar literal']);
  assert.deepEqual(store.retrieve({ query: 'foo AND OR bar' }).items.map(item => item.content), ['foo AND OR bar literal']);
  for (const query of ['(())', '(()())', '"!!!"']) assert.deepEqual(store.retrieve({ query }), { total: 0, items: [] });
});

test('retrieve supports escaped phrases, phrase prefixes, and NUL separators', async (t) => {
  const store = await createStore(t);
  for (const content of ['say hello', 'say filler hello', 'foo bar', 'foo baz']) store.retain({ content });
  assert.deepEqual(store.retrieve({ query: '"say ""hello"""' }).items.map(item => item.content), ['say hello']);
  assert.deepEqual(store.retrieve({ query: '"foo ba"*' }).items.map(item => item.content).sort(), ['foo bar', 'foo baz']);
  assert.deepEqual(store.retrieve({ query: 'foo\0bar' }).items.map(item => item.content), ['foo bar']);
});

test('retrieve implements NEAR groups and keeps infix NEAR literal', async (t) => {
  const store = await createStore(t);
  for (const content of ['alpha beta', 'beta alpha', 'alpha x beta', 'alpha near beta', 'alpha beta gamma']) store.retain({ content });
  for (const query of ['NEAR(alpha beta, 0)', 'near(alpha beta,0)']) {
    assert.deepEqual(store.retrieve({ query }).items.map(item => item.content).sort(), ['alpha beta', 'alpha beta gamma', 'beta alpha']);
  }
  assert.deepEqual(store.retrieve({ query: 'NEAR("alpha beta" gam*, 0)' }).items.map(item => item.content), ['alpha beta gamma']);
  assert.deepEqual(store.retrieve({ query: 'alpha NEAR beta' }).items.map(item => item.content), ['alpha near beta']);
});

test('retrieve handles generated malformed syntax and deep groups without parser errors', async (t) => {
  const store = await createStore(t);
  store.retain({ content: 'foo bar near and or 東京 é pi-adapter' });
  const atoms = ['foo', 'bar', '東京', 'é', 'pi-adapter', 'AND', 'or', 'NOT', 'NEAR', '(', ')', '"', '"foo bar"', '*', '!!!', ',', '0', '\0'];
  let state = 123456789;
  for (let sample = 0; sample < 1000; sample += 1) {
    const query = Array.from({ length: 8 }, () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return atoms[state % atoms.length];
    }).join(' ');
    assert.doesNotThrow(() => store.retrieve({ query }), query);
  }
  assert.equal(store.retrieve({ query: '('.repeat(2048) + 'foo' + ')'.repeat(2048) }).total, 1);
});

test('retrieve preserves database errors instead of labeling them invalid search syntax', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-search-storage-error-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); store.close(); });
  store.retain({ content: 'Search target' });
  raw.exec('DROP TABLE memories_fts');
  assert.throws(() => store.retrieve({ query: 'Search' }), error => error.code === 'ERR_SQLITE_ERROR' && !(error instanceof TypeError));
  assert.equal(store.export().length, 1);
});

test('retrieve filters memories by metadata source', async (t) => {
  const store = await createStore(t);
  const pi = store.retain({ content: 'Pi source memory', metadata: { source: 'pi' } });
  store.retain({ content: 'Claude source memory', metadata: { source: 'claude-code' } });
  store.retain({ content: 'Legacy source memory' });

  const result = store.retrieve({ source: 'pi' });

  assert.equal(result.total, 1);
  assert.deepEqual(result.items.map(({ id }) => id), [pi.id]);
  assert.throws(() => store.retrieve({ source: '' }), /source must be a non-empty string/);
});

test('retrieve baseline preserves deterministic relevance and explicit ordering', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => store.close());
  const exact = store.retain({
    content: 'SQLite memory retrieval',
    kind: 'decision',
    namespace: 'retrieval',
    tags: ['architecture', 'retrieval'],
    importance: 0.9,
    confidence: 0.8,
  });
  const sqlite = store.retain({
    content: 'SQLite retrieval',
    kind: 'note',
    namespace: 'retrieval',
    tags: ['retrieval'],
    importance: 0.7,
    confidence: 0.9,
  });
  const memory = store.retain({
    content: 'Memory retrieval',
    kind: 'note',
    namespace: 'retrieval',
    tags: ['retrieval'],
    importance: 0.5,
    confidence: 0.6,
  });
  const expired = store.retain({
    content: 'SQLite memory retrieval expired',
    namespace: 'retrieval',
    expires_at: '2000-01-01T00:00:00.000Z',
  });
  const removed = store.retain({ content: 'SQLite memory retrieval removed', namespace: 'retrieval' });
  const firstTie = store.retain({ content: 'First tie', namespace: 'ties', importance: 0.5 });
  const secondTie = store.retain({ content: 'Second tie', namespace: 'ties', importance: 0.5 });
  const older = store.retain({ content: 'Older listing', namespace: 'recency' });
  const newer = store.retain({ content: 'Newer listing', namespace: 'recency' });
  const db = new DatabaseSync(path);
  db.prepare('UPDATE memories SET created_at = ?, updated_at = ? WHERE id = ?').run('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', older.id);
  db.prepare('UPDATE memories SET created_at = ?, updated_at = ? WHERE id = ?').run('2026-01-01T00:00:01.000Z', '2026-01-01T00:00:01.000Z', newer.id);
  db.close();
  store.remove({ id: removed.id });

  assert.deepEqual(store.retrieve({ query: 'SQLite memory retrieval', namespace: 'retrieval' }).items.map(({ id }) => id), [exact.id]);
  const overlap = store.retrieve({ query: 'SQLite OR memory', namespace: 'retrieval' }).items.map(({ id }) => id);
  assert.equal(overlap[0], exact.id);
  assert.deepEqual(overlap.slice(1), [sqlite.id, memory.id]);
  assert.deepEqual(
    store.retrieve({ namespace: 'retrieval', tags: ['architecture', 'retrieval'] }).items.map(({ id }) => id),
    [exact.id],
  );
  assert.deepEqual(
    store.retrieve({ namespace: 'retrieval', order_by: 'importance' }).items.map(({ id }) => id),
    [memory.id, sqlite.id, exact.id],
  );
  assert.deepEqual(
    store.retrieve({ namespace: 'retrieval', order_by: 'confidence' }).items.map(({ id }) => id),
    [memory.id, exact.id, sqlite.id],
  );
  assert.deepEqual(store.retrieve({ namespace: 'retrieval', expires: 'expired' }).items.map(({ id }) => id), [expired.id]);
  assert.deepEqual(
    store.retrieve({ namespace: 'ties', order_by: 'importance' }).items.map(({ id }) => id),
    [firstTie.id, secondTie.id].sort(),
  );
  assert.deepEqual(store.retrieve({ namespace: 'recency' }).items.map(({ id }) => id), [newer.id, older.id]);
});

test('relevance prefers importance when lexical scores tie', async (t) => {
  const store = await createStore(t);
  const record = {
    content: 'Priority ranking target',
    kind: 'note',
    scope: 'project',
    namespace: 'priority',
    confidence: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    expires_at: null,
    removed_at: null,
    metadata: {},
    tags: [],
  };
  store.import([
    { ...record, id: '10000000-0000-4000-8000-000000000001', importance: 0.1 },
    { ...record, id: 'f0000000-0000-4000-8000-000000000002', importance: 0.9 },
  ]);

  assert.deepEqual(
    store.retrieve({ query: 'Priority ranking target', namespace: 'priority' }).items.map(({ importance }) => importance),
    [0.9, 0.1],
  );
});

test('retrieve excludes expired and removed memories and supports pagination', async (t) => {
  const store = await createStore(t);
  const first = store.retain({ content: 'first visible memory' });
  const second = store.retain({ content: 'second visible memory' });
  const expired = store.retain({
    content: 'expired visible memory',
    expires_at: '2000-01-01T00:00:00.000Z',
  });
  store.remove({ id: second.id });

  assert.equal(store.recall({ id: expired.id }), null);
  assert.equal(store.recall({ id: second.id }), null);
  const result = store.retrieve({ order_by: 'id', limit: 1, offset: 0 });
  assert.equal(result.total, 1);
  assert.equal(result.items[0].id, first.id);
});

test('retrieve can explicitly inspect expired memories', async (t) => {
  const store = await createStore(t);
  const expired = store.retain({ content: 'expired memory', expires_at: '2000-01-01T00:00:00.000Z' });

  assert.equal(store.retrieve({}).total, 0);
  assert.equal(store.retrieve({ expires: 'expired' }).items[0].id, expired.id);
});

test('FTS follows retained updates and removal', async (t) => {
  const store = await createStore(t);
  const memory = store.retain({ content: 'Initial keyword' });
  store.retain({ id: memory.id, content: 'Replacement keyword' });

  assert.equal(store.retrieve({ query: 'Initial' }).total, 0);
  assert.equal(store.retrieve({ query: 'Replacement' }).items[0].id, memory.id);
  store.remove({ id: memory.id });
  assert.equal(store.retrieve({ query: 'Replacement' }).total, 0);
});

test('retain restores a soft-removed memory and preserves unspecified fields', async (t) => {
  const store = await createStore(t);
  const memory = store.retain({
    content: 'Original keyword',
    kind: 'decision',
    importance: 0.9,
    tags: ['architecture'],
  });
  const removed = store.remove({ id: memory.id });
  assert.equal(removed.mode, 'soft');

  const restored = store.retain({ id: memory.id, content: 'Restored keyword' });
  assert.equal(restored.content, 'Restored keyword');
  assert.equal(restored.kind, 'decision');
  assert.equal(restored.importance, 0.9);
  assert.deepEqual(restored.tags, ['architecture']);
  assert.equal(restored.removed_at, null);
  assert.equal(store.recall({ id: memory.id }).id, memory.id);
  assert.equal(store.retrieve({ query: 'Restored' }).items[0].id, memory.id);
});

test('purge remove permanently deletes active and soft-removed memories', async (t) => {
  const store = await createStore(t);
  const active = store.retain({ content: 'Active purge target', tags: ['active'] });
  const purgedActive = store.remove({ id: active.id, mode: 'purge' });
  assert.equal(purgedActive.mode, 'purge');
  assert.equal(store.retrieve({ query: 'Active purge' }).total, 0);
  assert.throws(() => store.retain({ id: active.id, content: 'Cannot restore' }), /does not exist/);

  const removed = store.retain({ content: 'Removed purge target', tags: ['removed'] });
  store.remove({ id: removed.id });
  const purgedRemoved = store.remove({ id: removed.id, mode: 'purge' });
  assert.equal(purgedRemoved.mode, 'purge');
  assert.throws(() => store.retain({ id: removed.id, content: 'Cannot restore' }), /does not exist/);
});

test('purge scrubs newly deleted ordinary-table content in the live database', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-purge-bytes-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const marker = 'private_metadata_marker_7d63c9';
  try {
    const memory = store.retain({ content: 'Purge byte target', metadata: { secret: marker.repeat(1000) } });
    assert.equal(readFileSync(path).includes(Buffer.from(marker)), true);
    store.remove({ id: memory.id, mode: 'purge' });
  } finally { store.close(); }
  assert.equal(readFileSync(path).includes(Buffer.from(marker)), false);
});

test('patch and soft removal scrub newly obsolete FTS segment terms', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-fts-delete-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); store.close(); });
  const obsolete = 'obsoletesecret7d63c9';
  const replacement = 'replacementsecret7d63c9';
  const memory = store.retain({ content: obsolete });
  const segmentsContain = term => raw.prepare('SELECT block FROM memories_fts_data').all().some(({ block }) => Buffer.from(block).includes(Buffer.from(term)));
  assert.equal(segmentsContain(obsolete), true);
  store.retain({ id: memory.id, content: replacement });
  assert.equal(segmentsContain(obsolete), false);
  assert.equal(segmentsContain(replacement), true);
  store.remove({ id: memory.id });
  assert.equal(segmentsContain(replacement), false);
  assert.equal(store.export()[0].content, replacement);
  assert.equal(store.verify().ok, true);
});

test('read-only opening does not enable persistent FTS deletion protection', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-readonly-delete-'));
  const path = join(directory, 'memory.db');
  open(path).close();
  const raw = new DatabaseSync(path);
  raw.exec("INSERT INTO memories_fts(memories_fts, rank) VALUES('secure-delete', 0)");
  raw.close();
  const before = readFileSync(path);
  const store = open(path, { readOnly: true });
  try { assert.equal(store.verify().ok, true); }
  finally { store.close(); }
  assert.deepEqual(readFileSync(path), before);
});

test('enabling FTS protection rolls back with a failed mutation on an existing store', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-delete-rollback-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const memory = store.retain({ content: 'Existing deletion target', tags: ['original'] });
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); store.close(); });
  raw.exec("INSERT INTO memories_fts(memories_fts, rank) VALUES('secure-delete', 0); CREATE TRIGGER reject_delete BEFORE DELETE ON memories BEGIN SELECT RAISE(ABORT, 'rejected purge'); END");
  assert.throws(() => store.remove({ id: memory.id, mode: 'purge' }), /rejected purge/);
  assert.equal(raw.prepare("SELECT v FROM memories_fts_config WHERE k = 'secure-delete'").get().v, 0);
  assert.deepEqual(store.export(), [memory]);
  assert.equal(store.verify().ok, true);
  raw.exec('DROP TRIGGER reject_delete');
  store.remove({ id: memory.id, mode: 'purge' });
  assert.equal(raw.prepare("SELECT v FROM memories_fts_config WHERE k = 'secure-delete'").get().v, 1);
  assert.deepEqual(store.export(), []);
});

test('purge preserves an existing WAL reader snapshot and does not erase WAL history', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-delete-wal-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const raw = new DatabaseSync(path);
  t.after(() => { raw.close(); store.close(); });
  raw.exec('PRAGMA journal_mode = WAL');
  const marker = 'walhistorysecret7d63c9';
  const memory = store.retain({ content: marker });
  raw.exec('BEGIN DEFERRED');
  assert.equal(raw.prepare('SELECT content FROM memories WHERE id = ?').get(memory.id).content, marker);
  store.remove({ id: memory.id, mode: 'purge' });
  assert.deepEqual(store.export(), []);
  assert.equal(raw.prepare('SELECT content FROM memories WHERE id = ?').get(memory.id).content, marker);
  assert.equal(readFileSync(`${path}-wal`).includes(Buffer.from(marker)), true);
  raw.exec('COMMIT');
  assert.equal(raw.prepare('SELECT content FROM memories WHERE id = ?').get(memory.id), undefined);
  assert.equal(store.verify().ok, true);
});

test('purge covers expired rows, tags, FTS, exports, and repair without erasing other records', async (t) => {
  const store = await createStore(t);
  const expired = store.retain({ content: 'Expired purge target', tags: ['expired'], expires_at: '2000-01-01T00:00:00.000Z' });
  const survivor = store.retain({ content: 'Surviving target', tags: ['survivor'] });
  assert.equal(store.remove({ id: expired.id }), null);
  assert.equal(store.remove({ id: expired.id, mode: 'purge' }).mode, 'purge');
  assert.equal(store.remove({ id: expired.id, mode: 'purge' }), null);
  assert.deepEqual(store.export(), [survivor]);
  store.rebuildFts();
  assert.equal(store.retrieve({ query: 'Expired', expires: 'any' }).total, 0);
  assert.equal(store.verify().ok, true);
});

test('mutation timestamps advance under frozen and backward clocks across connections', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-clock-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  const other = open(path);
  t.after(() => { other.close(); store.close(); });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-04T00:00:00.000Z') });
  const memory = store.retain({ content: 'Clock target' });
  assert.equal(memory.created_at, '2026-10-04T00:00:00.000Z');
  assert.equal(memory.updated_at, memory.created_at);
  const first = store.retain({ id: memory.id, content: 'Frozen patch' });
  assert.equal(first.updated_at, '2026-10-04T00:00:00.001Z');
  t.mock.timers.setTime(Date.parse('2026-10-03T00:00:00.000Z'));
  const second = other.retain({ id: memory.id, importance: 0.8 });
  assert.equal(second.updated_at, '2026-10-04T00:00:00.002Z');
  const removal = store.remove({ id: memory.id });
  assert.equal(removal.removed_at, '2026-10-04T00:00:00.003Z');
  assert.equal(store.export()[0].updated_at, removal.removed_at);
  const restored = other.retain({ id: memory.id });
  assert.equal(restored.updated_at, '2026-10-04T00:00:00.004Z');
  assert.equal(restored.created_at, memory.created_at);
  assert.equal(restored.removed_at, null);
  t.mock.timers.setTime(Date.parse('2026-10-06T00:00:00.000Z'));
  assert.equal(store.retain({ id: memory.id }).updated_at, '2026-10-06T00:00:00.000Z');
  assert.equal(store.verify().ok, true);
});

test('future imports retain exact timestamps and mutations advance them without changing expiry time', async (t) => {
  const store = await createStore(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-04T00:00:00.000Z') });
  const seed = store.retain({ content: 'Future import target' });
  store.remove({ id: seed.id, mode: 'purge' });
  const record = { ...seed, created_at: '2099-01-01T00:00:00.000Z', updated_at: '2099-01-02T00:00:00.000Z', expires_at: '2026-10-05T00:00:00.000Z' };
  store.import([record]);
  assert.deepEqual(store.export(), [record]);
  const patched = store.retain({ id: seed.id, tags: ['future'] });
  assert.equal(patched.updated_at, '2099-01-02T00:00:00.001Z');
  assert.equal(store.recall({ id: seed.id }).id, seed.id);
  assert.equal(store.retrieve().total, 1);
  t.mock.timers.setTime(Date.parse('2026-10-05T00:00:00.000Z'));
  assert.equal(store.recall({ id: seed.id }), null);
  assert.equal(store.retrieve().total, 0);
});

test('timestamp exhaustion rejects patches and soft removal atomically but permits purge', async (t) => {
  const store = await createStore(t);
  const seed = store.retain({ content: 'Timestamp boundary', tags: ['original'] });
  store.remove({ id: seed.id, mode: 'purge' });
  const record = { ...seed, updated_at: '9999-12-31T23:59:59.999Z' };
  store.import([record]);
  assert.throws(() => store.retain({ id: seed.id, content: 'Must roll back', tags: ['changed'] }), RangeError);
  assert.throws(() => store.remove({ id: seed.id }), RangeError);
  assert.deepEqual(store.export(), [record]);
  assert.equal(store.retrieve({ query: 'boundary' }).total, 1);
  assert.equal(store.verify().ok, true);
  assert.equal(store.remove({ id: seed.id, mode: 'purge' }).mode, 'purge');
});

test('creation rejects a clock outside the canonical timestamp range without storing a record', async (t) => {
  const store = await createStore(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('+010000-01-01T00:00:00.000Z') });
  assert.throws(() => store.retain({ content: 'Out of range clock', tags: ['clock'] }), /created_at/);
  assert.deepEqual(store.export(), []);
  assert.equal(store.verify().ok, true);
});

test('rejects impossible canonical timestamps on retain and import', async (t) => {
  const store = await createStore(t);
  const memory = store.retain({ content: 'Valid timestamp target' });
  const impossible = '2026-02-31T00:00:00.000Z';

  assert.throws(() => store.retain({ content: 'Impossible date', expires_at: impossible }), /expires_at/);
  assert.throws(() => store.import([{ ...memory, created_at: impossible }]), /created_at/);
});

test('rejects non-canonical kebab-case slugs across public paths', async (t) => {
  const store = await createStore(t);
  const memory = store.retain({ content: 'Valid slug target' });

  assert.throws(() => store.retain({ content: 'Trailing hyphen', namespace: 'project-' }), /namespace/);
  assert.throws(() => store.retrieve({ tags: ['double--hyphen'] }), /tag/);
  assert.throws(() => store.import([{ ...memory, namespace: 'project-' }]), /namespace/);
});

test('rejects metadata values that JSON would silently coerce or omit', async (t) => {
  const store = await createStore(t);

  assert.throws(() => store.retain({ content: 'Undefined metadata', metadata: { value: undefined } }), /metadata/);
  assert.throws(() => store.retain({ content: 'Non-finite metadata', metadata: { value: NaN } }), /metadata/);
  assert.throws(() => store.retain({ content: 'Nested metadata', metadata: { values: [1, undefined] } }), /metadata/);
  assert.throws(() => store.retain({ content: 'Date metadata', metadata: { value: new Date() } }), /metadata/);
  assert.throws(() => store.retain({ content: 'Map metadata', metadata: { value: new Map() } }), /metadata/);
});

test('verify reports impossible stored timestamps', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-verify-date-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => store.close());
  const memory = store.retain({ content: 'Corrupt timestamp target' });
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.prepare('UPDATE memories SET created_at = ? WHERE id = ?').run('2026-02-31T00:00:00.000Z', memory.id);

  assert.deepEqual(store.verify().issues, [{ code: 'memory_field', count: 1, ids: [memory.id] }]);
});

test('verify reports updated_at earlier than created_at', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-verify-date-order-'));
  const path = join(directory, 'memory.db');
  const store = open(path);
  t.after(() => store.close());
  const memory = store.retain({ content: 'Corrupt timestamp order target' });
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.prepare('UPDATE memories SET created_at = ?, updated_at = ? WHERE id = ?')
    .run('2026-09-06T01:00:00.000Z', '2026-09-06T00:00:00.000Z', memory.id);

  assert.deepEqual(store.verify().issues, [{ code: 'memory_field', count: 1, ids: [memory.id] }]);
});

test('enforces canonical public field conventions', async (t) => {
  const store = await createStore(t);
  assert.throws(() => store.retain({ content: 'x', metadata: '{not json' }), /metadata/);
  assert.throws(() => store.retain({ content: 'x', kind: 'summary' }), /kind/);
  assert.throws(() => store.retrieve({ kind: 'summary' }), /kind/);
  assert.throws(() => store.retain({ content: 'x', scope: 'team' }), /scope/);
  assert.throws(() => store.retrieve({ scope: 'team' }), /scope/);
  assert.throws(() => store.retain({ content: 'x', namespace: 'Project Name' }), /namespace/);
  assert.throws(() => store.retrieve({ namespace: 'Project Name' }), /namespace/);
  assert.throws(() => store.retain({ content: 'x', tags: ['Project Name'] }), /tag/);
  assert.throws(() => store.retrieve({ tags: ['Project Name'] }), /tag/);
  assert.throws(() => store.retain({ content: 'x', expires_at: '2026-08-25' }), /expires_at/);
  assert.throws(() => store.recall({ id: 'not-a-uuid' }), /id/);
  assert.throws(() => store.remove({ id: 'not-a-uuid' }), /id/);
  assert.throws(() => store.retain({ content: 'x', importance: 1.1 }), /importance/);
  assert.throws(() => store.retrieve({ limit: 0 }), /limit/);
  assert.throws(() => store.retrieve({ confidence: { gte: 2 } }), /confidence/);
  assert.throws(() => store.remove({ id: '00000000-0000-4000-8000-000000000000', mode: 'hard' }), /mode/);
  assert.throws(() => store.remove({ id: '00000000-0000-4000-8000-000000000000', mode: 'forever' }), /mode/);
});
