import assert from 'node:assert/strict';
import { access, chmod, link, mkdir, mkdtemp, readFile, readdir, stat, symlink, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type: 'json' };
import corePkg from '../../nmnm-core/package.json' with { type: 'json' };
import uiPkg from '../../nmnm-ui/package.json' with { type: 'json' };
import { open } from '../../nmnm-core/src/index.js';

const isolatedHome = await mkdtemp(join(tmpdir(), 'nmnm-cli-test-home-'));
after(() => rm(isolatedHome, { recursive: true, force: true }));
const cli = fileURLToPath(new URL('../bin/nmnm.js', import.meta.url));

test('CLI forwards ui help/version aliases and rejects unsupported UI flags', () => {
  for (const flag of ['--help', '-h']) {
    const help = run('ui', flag);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /Usage: nmnm ui/);
    assert.match(help.stdout, /--no-auto/);
  }
  for (const flag of ['--version', '-v']) {
    const version = run('ui', flag);
    assert.equal(version.status, 0, version.stderr);
    assert.equal(version.stdout.trim(), uiPkg.version);
  }
  for (const args of [['ui', '--db', 'memory.db'], ['ui', '-p', '65536'], ['ui', '--unknown'], ['--web'], ['web']]) {
    const output = run(...args); assert.equal(output.status, 1);
  }
});

test('CLI exports to a long valid filename without leaving temporary files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-long-export-'));
  const source = join(directory, 'memory.db');
  const output = join(directory, 'x'.repeat(240) + '.jsonl');
  assert.equal(run('retain', 'Long export filename', '--db', source, '--scope', 'project').status, 0);
  const result = run('export', '--db', source, '--out', output);
  assert.equal(result.status, 0, result.stderr);
  assert.match(await readFile(output, 'utf8'), /Long export filename/);
  assert.equal((await readdir(directory)).length, 2);
});

test('CLI JSONL import, reads and export preserve embedded NUL', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-cli-nul-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = join(directory, 'source.db');
  const target = join(directory, 'target.db');
  const input = join(directory, 'input.jsonl');
  const output = join(directory, 'output.jsonl');
  const created = run('retain', 'Template', '--db', source, '--scope', 'project', '--json');
  assert.equal(created.status, 0, created.stderr);
  const memory = { ...JSON.parse(created.stdout), content: 'alpha\0beta😀', metadata: { note: 'meta\0data' } };
  await writeFile(input, JSON.stringify({ _format: 'nanomneme', _version: 1 }) + '\n' + JSON.stringify(memory) + '\n');
  const imported = run('import', input, '--db', target);
  assert.equal(imported.status, 0, imported.stderr);
  const recalled = run('recall', memory.id, '--db', target, '--json');
  assert.equal(recalled.status, 0, recalled.stderr);
  assert.deepEqual(JSON.parse(recalled.stdout), memory);
  const retrieved = run('retrieve', 'beta', '--db', target, '--json');
  assert.equal(retrieved.status, 0, retrieved.stderr);
  assert.equal(JSON.parse(retrieved.stdout).items[0].content, memory.content);
  const exported = run('export', '--db', target, '--out', output);
  assert.equal(exported.status, 0, exported.stderr);
  assert.deepEqual(JSON.parse((await readFile(output, 'utf8')).trim().split('\n')[1]), memory);
  const verified = run('verify', '--db', target);
  assert.equal(verified.status, 0, verified.stderr);
});

test('CLI rejects dangling database symlinks without creating their targets', { skip: process.platform === 'win32' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-cli-dangling-store-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const alias = join(directory, 'alias.db');
  const target = join(directory, 'target.db');
  await symlink('target.db', alias);
  const id = '11111111-1111-4111-8111-111111111111';
  for (const args of [['retain', 'Do not persist', '--scope', 'project'], ['recall', id], ['retrieve'], ['remove', id]]) {
    const result = run(...args, '--db', alias);
    assert.equal(result.status, 1);
    await assert.rejects(access(target));
    assert.deepEqual(await readdir(directory), ['alias.db']);
  }
});

test('CLI rejects malformed Unicode import before creating the destination', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-invalid-unicode-'));
  const source = join(directory, 'source.db');
  const target = join(directory, 'target.db');
  const memory = JSON.parse(run('retain', 'Unicode template', '--db', source, '--scope', 'project', '--json').stdout);
  const file = join(directory, 'invalid.jsonl');
  await writeFile(file, JSON.stringify({ _format: 'nanomneme', _version: 1 }) + '\n' + JSON.stringify({ ...memory, content: 'before\ud800after' }) + '\n');
  const result = run('import', file, '--db', target);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unicode/);
  await assert.rejects(access(target));
});

test('CLI rejects invalid UTF-8 before creating or modifying an import destination', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-import-utf8-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const existing = join(directory, 'existing.db');
  const missing = join(directory, 'missing', 'memory.db');
  const source = open(':memory:');
  const memory = source.retain({ content: 'UTF8MARKER' });
  source.close();
  const original = run('retain', 'Keep existing data', '--db', existing, '--scope', 'project', '--json');
  assert.equal(original.status, 0, original.stderr);
  const before = await readFile(existing);
  const file = join(directory, 'memory.jsonl');
  const prefix = JSON.stringify({ _format: 'nanomneme', _version: 1 }) + '\n';
  for (const invalid of [[0xff], [0xc0, 0xaf], [0xed, 0xa0, 0x80], [0xe2, 0x82]]) {
    const line = Buffer.from(prefix + JSON.stringify(memory) + '\n');
    const index = line.indexOf('UTF8MARKER');
    await writeFile(file, Buffer.concat([line.subarray(0, index), Buffer.from(invalid), line.subarray(index + 10)]));
    for (const target of [missing, existing]) {
      const result = run('import', file, '--db', target);
      assert.equal(result.status, 1, JSON.stringify(invalid));
      assert.match(result.stderr, /UTF-8/);
    }
    await assert.rejects(access(join(directory, 'missing')));
    assert.deepEqual(await readFile(existing), before);
  }
  const content = 'Valid � 東京 😀';
  await writeFile(file, prefix + JSON.stringify({ ...memory, content }) + '\n');
  const result = run('import', file, '--db', missing);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(run('recall', memory.id, '--db', missing, '--json').stdout).content, content);
});

test('CLI rejects source sidecars and aliases without replacing WAL data', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-export-sidecars-'));
  const source = join(directory, 'memory.db');
  const sourceAlias = join(directory, 'source-alias.db');
  const first = run('retain', 'Checkpointed', '--db', source, '--scope', 'project');
  assert.equal(first.status, 0, first.stderr);
  await symlink(source, sourceAlias);
  const raw = new DatabaseSync(source);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0');
  const store = open(source);
  t.after(() => { store.close(); raw.close(); });
  const retained = store.retain({ content: 'WAL-only committed memory' });
  const before = await readFile(source + '-wal');
  const walAlias = join(directory, 'wal-alias');
  await link(source + '-wal', walAlias);
  const walSymlink = join(directory, 'wal-symlink');
  await symlink(source + '-wal', walSymlink);
  const directoryAlias = join(directory, 'directory-alias');
  await symlink(directory, directoryAlias, 'dir');
  for (const output of [source + '-wal', source + '-shm', source + '-journal', walAlias, walSymlink, join(directoryAlias, 'memory.db-journal')]) {
    const result = run('export', '--db', sourceAlias, '--out', output);
    assert.equal(result.status, 1, output);
    assert.match(result.stderr, /source database/);
    assert.deepEqual(await readFile(source + '-wal'), before);
  }
  const recalled = run('recall', retained.id, '--db', source, '--json');
  assert.equal(recalled.status, 0, recalled.stderr);
  assert.equal(JSON.parse(recalled.stdout).content, 'WAL-only committed memory');
});

test('CLI rejects canonical null metadata before creating an import destination', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-import-null-metadata-'));
  const source = join(directory, 'source.db');
  const target = join(directory, 'target.db');
  const memory = JSON.parse(run('retain', 'Canonical import', '--db', source, '--scope', 'project', '--json').stdout);
  const file = join(directory, 'invalid.jsonl');
  await writeFile(file, JSON.stringify({ _format: 'nanomneme', _version: 1 }) + '\n' + JSON.stringify({ ...memory, metadata: null }) + '\n');
  const result = run('import', file, '--db', target);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /metadata/);
  await assert.rejects(access(target));
});

test('CLI exports privately and preserves stricter destination permissions', { skip: process.platform === 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-export-permissions-'));
  const source = join(directory, 'memory.db');
  const output = join(directory, 'memory.jsonl');
  const retained = run('retain', 'Private export', '--db', source, '--scope', 'project');
  assert.equal(retained.status, 0, retained.stderr);
  const exportWithPermissiveUmask = () => spawnSync(process.execPath, ['--input-type=module', '-e',
    'process.umask(0); const { main } = await import(process.argv[1]); main(["export", "--db", process.argv[2], "--out", process.argv[3]]);',
    new URL('../bin/nmnm.js', import.meta.url).href, source, output], { encoding: 'utf8' });
  assert.equal(exportWithPermissiveUmask().status, 0);
  assert.equal((await stat(output)).mode & 0o777, 0o600);
  await chmod(output, 0o400);
  assert.equal(exportWithPermissiveUmask().status, 0);
  assert.equal((await stat(output)).mode & 0o777, 0o400);
  await chmod(output, 0o644);
  assert.equal(exportWithPermissiveUmask().status, 0);
  assert.equal((await stat(output)).mode & 0o777, 0o600);
  assert.match(await readFile(output, 'utf8'), /Private export/);
});

test('CLI verify reports unsafe permissions without modifying the database', { skip: process.platform === 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-cli-permission-report-'));
  const source = join(directory, 'memory.db');
  assert.equal(run('retain', 'Permission report', '--db', source, '--scope', 'project').status, 0);
  await chmod(source, 0o644);
  const before = await readFile(source);
  const result = run('verify', '--db', source, '--json');
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).issues, [{ code: 'file_permissions', count: 1, ids: ['database'] }]);
  assert.equal((await stat(source)).mode & 0o777, 0o644);
  assert.deepEqual(await readFile(source), before);
});

test('CLI verify reports unsafe real sidecars through a database symlink', { skip: process.platform === 'win32' }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-cli-alias-permissions-'));
  const db = join(directory, 'memory.db');
  const store = open(db);
  const raw = new DatabaseSync(db);
  t.after(async () => { raw.close(); store.close(); await rm(directory, { recursive: true, force: true }); });
  raw.exec('PRAGMA journal_mode = WAL');
  store.retain({ content: 'Private WAL content' });
  const alias = join(directory, 'alias.db');
  await symlink(db, alias);
  await chmod(db + '-wal', 0o644);
  const before = await readFile(db + '-wal');
  const result = run('verify', '--db', alias, '--json');
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).issues, [{ code: 'file_permissions', count: 1, ids: ['wal'] }]);
  assert.deepEqual(await readFile(db + '-wal'), before);
  assert.equal((await stat(db + '-wal')).mode & 0o777, 0o644);
});

test('CLI reports installed cli, core, and ui versions without opening a database', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-version-'));
  const long = runIn(directory, '--version');
  const short = runIn(directory, '-v');

  assert.equal(long.status, 0, long.stderr);
  assert.equal(short.status, 0, short.stderr);
  const expected = `cli ${pkg.version}\ncore ${corePkg.version}\nui ${uiPkg.version}\n`;
  assert.equal(long.stdout, expected);
  assert.equal(short.stdout, expected);
  await assert.rejects(access(join(directory, '.nanomneme', 'memory.db')));
});

test('CLI help lists command-specific maintenance options', () => {
  const result = run('--help');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Remove options: --purge/);
  assert.match(result.stdout, /Export options: --out <file>/);
  assert.match(result.stdout, /Repair options: --rebuild-fts/);
  assert.match(result.stdout, /Use -- before content or a query that starts with --/);
});

test('CLI rejects options unsupported by each command without creating a database', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-options-'));
  const id = '00000000-0000-4000-8000-000000000000';

  for (const [args, message] of [
    [['retain', 'Memory', '--limit', '1'], /--limit is not valid with retain/],
    [['recall', id, '--tags', 'test'], /--tags is not valid with recall/],
    [['retrieve', '--metadata', '{}'], /--metadata is not valid with retrieve/],
    [['remove', id, '--kind', 'note'], /--kind is not valid with remove/],
    [['verify', '--limit', '1'], /--limit is not valid with verify/],
    [['export', '--limit', '1'], /--limit is not valid with export/],
    [['import', 'missing.jsonl', '--limit', '1'], /--limit is not valid with import/],
    [['repair', '--limit', '1'], /--limit is not valid with repair/],
  ]) {
    const result = runIn(directory, ...args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, message);
  }
  await assert.rejects(access(join(directory, '.nanomneme', 'memory.db')));
});

test('CLI validates commands and positional arguments before creating a database', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-command-'));

  for (const [args, message] of [
    [['--limit', '1'], /command is required/],
    [['unknown'], /unknown command: unknown/],
    [['recall'], /recall requires an id/],
    [['verify', 'unexpected'], /verify does not accept arguments/],
  ]) {
    const result = runIn(directory, ...args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, message);
  }
  await assert.rejects(access(join(directory, '.nanomneme', 'memory.db')));
});

test('CLI accepts -- before content or a query that starts with --', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-end-options-'));
  const db = join(directory, 'memory.db');
  const retained = run('retain', '--db', db, '--scope', 'project', '--json', '--', '--leading content');

  assert.equal(retained.status, 0, retained.stderr);
  assert.equal(JSON.parse(retained.stdout).content, '--leading content');
  const query = run('retrieve', '--db', db, '--json', '--', '--leading');
  assert.equal(query.status, 0, query.stderr);
  const retrieved = JSON.parse(query.stdout);
  assert.equal(retrieved.total, 1);
  assert.equal(retrieved.items[0].content, '--leading content');
});

test('CLI joins unquoted retrieve words into a single query', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-multiword-'));
  const db = join(directory, 'memory.db');
  run('retain', 'embedded SQLite storage engine', '--db', db, '--scope', 'project');
  run('retain', 'unrelated duckdb note', '--db', db, '--scope', 'project');

  const combined = run('retrieve', 'SQLite', 'storage', '--db', db, '--json');
  assert.equal(combined.status, 0, combined.stderr);
  const result = JSON.parse(combined.stdout);
  assert.equal(result.total, 1);
  assert.equal(result.items[0].content, 'embedded SQLite storage engine');
});

test('CLI exposes Unicode, grouped Boolean, and proximity searches through core', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-cli-search-grammar-'));
  const path = join(directory, 'memory.db');
  for (const content of ['東京 alpha beta', 'alpha x beta', 'gamma delta']) {
    const result = run('retain', content, '--db', path, '--scope', 'project');
    assert.equal(result.status, 0, result.stderr);
  }
  for (const [query, expected] of [
    ['東京', ['東京 alpha beta']],
    ['東京 OR (gamma AND delta)', ['gamma delta', '東京 alpha beta']],
    ['NEAR(alpha beta, 0)', ['東京 alpha beta']],
  ]) {
    const result = run('retrieve', query, '--db', path, '--json');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).items.map(item => item.content).sort(), expected);
  }
});

test('CLI exports canonical JSONL and imports it atomically', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-portable-cli-'));
  const source = join(directory, 'source.db');
  const target = join(directory, 'target.db');
  const first = JSON.parse(run('retain', 'Portable CLI memory', '--db', source, '--scope', 'project', '--tags', 'portable', '--json').stdout);
  const removed = JSON.parse(run('retain', 'Removed portable CLI memory', '--db', source, '--scope', 'project', '--json').stdout);
  run('remove', removed.id, '--db', source);

  const exported = run('export', '--db', source);
  assert.equal(exported.status, 0, exported.stderr);
  const lines = exported.stdout.trimEnd().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines[0], { _format: 'nanomneme', _version: 1 });
  assert.equal(lines.length, 3);
  const file = join(directory, 'memory.jsonl');
  await writeFile(file, exported.stdout);

  const imported = run('import', file, '--db', target, '--json');
  assert.equal(imported.status, 0, imported.stderr);
  assert.deepEqual(JSON.parse(imported.stdout), { imported: 2 });
  assert.equal(JSON.parse(run('recall', first.id, '--db', target, '--json').stdout).id, first.id);
  assert.equal(JSON.parse(run('recall', removed.id, '--db', target, '--json').stdout), null);
});

test('CLI validates complete import input before creating the destination', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-cli-import-validation-'));
  const source = join(directory, 'invalid.jsonl');
  const destination = join(directory, 'destination.sqlite');
  const lines = [
    JSON.stringify({ _format: 'nanomneme', _version: 1 }),
    JSON.stringify({
      id: '7b8d1ac8-9a1d-4a73-913f-f7d5486ee090',
      kind: 'invalid',
      scope: 'project',
      namespace: 'default',
      content: 'Invalid memory',
      importance: 0.5,
      confidence: 1,
      tags: [],
      metadata: {},
      created_at: '2026-09-06T00:00:00.000Z',
      updated_at: '2026-09-06T00:00:00.000Z',
      expires_at: null,
      removed_at: null,
    }),
  ];
  await writeFile(source, `${lines.join('\n')}\n`);

  const result = run('import', source, '--db', destination);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /kind/);
  await assert.rejects(access(destination));
});

test('CLI refuses to export over its source database or an alias', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-export-safety-'));
  const source = join(directory, 'memory.db');
  const hardlink = join(directory, 'memory-hardlink.db');
  const symlinkPath = join(directory, 'memory-symlink.db');
  const memory = JSON.parse(run('retain', 'Export safety', '--db', source, '--scope', 'project', '--json').stdout);
  await link(source, hardlink);
  await symlink(source, symlinkPath);

  for (const output of [source, hardlink, symlinkPath]) {
    const exported = run('export', '--db', source, '--out', output);
    assert.notEqual(exported.status, 0);
    assert.match(exported.stderr, /--out cannot reference the source database/);
    const recalled = run('recall', memory.id, '--db', source, '--json');
    assert.equal(recalled.status, 0, recalled.stderr);
    assert.equal(JSON.parse(recalled.stdout).id, memory.id);
  }
});

test('CLI atomically replaces an existing export file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-export-atomic-'));
  const source = join(directory, 'memory.db');
  const output = join(directory, 'memory.jsonl');
  const snapshot = join(directory, 'previous.jsonl');
  run('retain', 'Atomic export target', '--db', source, '--scope', 'project');
  await writeFile(output, 'previous export\n');
  await link(output, snapshot);

  const exported = run('export', '--db', source, '--out', output);

  assert.equal(exported.status, 0, exported.stderr);
  assert.equal(await readFile(snapshot, 'utf8'), 'previous export\n');
  assert.deepEqual(JSON.parse((await readFile(output, 'utf8')).split('\n')[0]), { _format: 'nanomneme', _version: 1 });
  assert.equal((await readdir(directory)).some((name) => name.startsWith('.memory.jsonl.')), false);
});

test('CLI removes temporary files when atomic export replacement fails', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-export-cleanup-'));
  const source = join(directory, 'memory.db');
  const output = join(directory, 'memory.jsonl');
  run('retain', 'Failed export target', '--db', source, '--scope', 'project');
  await mkdir(output);
  await writeFile(join(output, 'marker'), 'unchanged');

  const exported = run('export', '--db', source, '--out', output);

  assert.notEqual(exported.status, 0);
  assert.equal(await readFile(join(output, 'marker'), 'utf8'), 'unchanged');
  assert.equal((await readdir(directory)).some((name) => name.startsWith('.memory.jsonl.')), false);
});

test('CLI repairs FTS only with the explicit rebuild flag', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-repair-cli-'));
  const db = join(directory, 'memory.db');
  const memory = JSON.parse(run('retain', 'Repair CLI target', '--db', db, '--scope', 'project', '--json').stdout);
  const raw = new DatabaseSync(db);
  const row = raw.prepare('SELECT rowid FROM memories WHERE id = ?').get(memory.id);
  raw.prepare('DELETE FROM memories_fts WHERE rowid = ?').run(row.rowid);
  raw.close();

  const repaired = run('repair', '--rebuild-fts', '--db', db, '--json');
  assert.equal(repaired.status, 0, repaired.stderr);
  assert.deepEqual(JSON.parse(repaired.stdout), {
    mode: 'rebuild-fts',
    rebuilt: 1,
    verification: { ok: true, schema_version: 1, issues: [] },
  });
  const missingFlag = run('repair', '--db', db);
  assert.notEqual(missingFlag.status, 0);
  assert.match(missingFlag.stderr, /--rebuild-fts is required/);
});

function run(...args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, HOME: isolatedHome } });
}

function runIn(directory, ...args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, HOME: directory },
  });
}

test('CLI escapes terminal controls while preserving stored and transferred content', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-terminal-output-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const db = join(directory, 'memory.db');
  const content = 'Text 東京\x1b[2J\x1b[H\x07\x08\r\n\t\x7f\u009b31m\u009dtitle';
  const retained = run('retain', content, '--db', db, '--scope', 'project');
  const store = open(db, { readOnly: true });
  const [memory] = store.export();
  store.close();
  assert.equal(memory.content, content);
  for (const result of [retained, run('recall', memory.id, '--db', db), run('retrieve', '--db', db)]) {
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
    assert.match(result.stdout, /Text 東京\\u001b\[2J/);
    assert.match(result.stdout, /\\u000d\\u000a\\u0009/);
  }
  const json = run('recall', memory.id, '--db', db, '--json');
  assert.equal(JSON.parse(json.stdout).content, content);
  assert.doesNotMatch(json.stdout, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
  const exported = run('export', '--db', db);
  assert.equal(JSON.parse(exported.stdout.trimEnd().split('\n')[1]).content, content);
  assert.doesNotMatch(exported.stdout, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
  const file = join(directory, 'memory.jsonl');
  assert.equal(run('export', '--db', db, '--out', file).status, 0);
  assert.equal(await readFile(file, 'utf8'), exported.stdout);
  const error = run('retrieve', '--bad\x1b[2J\noption', '--db', db);
  assert.equal(error.status, 1);
  assert.doesNotMatch(error.stderr, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
  assert.match(error.stderr, /\\u001b\[2J\\u000aoption/);
});

test('CLI performs all 4Rs with JSON output', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-cli-'));
  const db = join(directory, 'memory.db');
  const retained = run('retain', 'SQLite is embedded.', '--db', db, '--scope', 'project', '--kind', 'decision', '--tags', 'architecture,storage', '--json');
  assert.equal(retained.status, 0, retained.stderr);
  const memory = JSON.parse(retained.stdout);
  assert.equal(memory.kind, 'decision');

  const recalled = run('recall', memory.id, '--db', db, '--json');
  assert.deepEqual(JSON.parse(recalled.stdout), memory);

  const retrieved = run('retrieve', 'SQLite', '--db', db, '--kind', 'decision', '--json');
  assert.equal(JSON.parse(retrieved.stdout).items[0].id, memory.id);

  const removed = run('remove', memory.id, '--db', db, '--json');
  assert.equal(JSON.parse(removed.stdout).id, memory.id);
  assert.equal(JSON.parse(run('recall', memory.id, '--db', db, '--json').stdout), null);
});

test('CLI verifies existing project and global databases', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-verify-cli-'));
  const db = join(directory, 'memory.db');
  const retained = JSON.parse(run('retain', 'Verify CLI target', '--db', db, '--scope', 'project', '--json').stdout);
  const healthy = run('verify', '--db', db, '--json');
  assert.equal(healthy.status, 0, healthy.stderr);
  assert.deepEqual(JSON.parse(healthy.stdout), { ok: true, schema_version: 1, issues: [] });
  const readable = run('verify', '--db', db);
  assert.equal(readable.status, 0, readable.stderr);
  assert.match(readable.stdout, /^OK$/m);
  assert.match(readable.stdout, /^Schema version: 1$/m);

  const raw = new DatabaseSync(db);
  const row = raw.prepare('SELECT rowid FROM memories WHERE id = ?').get(retained.id);
  raw.prepare('DELETE FROM memories_fts WHERE rowid = ?').run(row.rowid);
  raw.close();
  const damaged = run('verify', '--db', db, '--json');
  assert.equal(damaged.status, 1);
  assert.equal(JSON.parse(damaged.stdout).issues[0].code, 'fts_missing');

  const home = await mkdtemp(join(tmpdir(), 'nmnm-verify-home-'));
  runIn(home, 'retain', 'Global verify target', '--global');
  const global = runIn(home, 'verify', '--global', '--json');
  assert.equal(global.status, 0, global.stderr);
  assert.equal(JSON.parse(global.stdout).ok, true);

  const missing = run('verify', '--db', join(directory, 'missing.db'));
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /does not exist/);
  const unexpectedArgument = run('verify', 'unexpected', '--db', db);
  assert.notEqual(unexpectedArgument.status, 0);
  assert.match(unexpectedArgument.stderr, /does not accept arguments/);
});

test('CLI prints readable output without --json and reports invalid input', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-cli-'));
  const db = join(directory, 'memory.db');
  const result = run(
    'retain', 'Readable output', '--db', db, '--scope', 'project',
    '--importance', '0.8', '--confidence', '0.9', '--metadata', '{"source":"test"}',
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^ID: /m);
  assert.match(result.stdout, /^Importance: 0.8$/m);
  assert.match(result.stdout, /^Confidence: 0.9$/m);
  assert.match(result.stdout, /^Expires: never$/m);
  assert.match(result.stdout, /^Created: \d{4}-\d{2}-\d{2}T/m);
  assert.match(result.stdout, /^Updated: \d{4}-\d{2}-\d{2}T/m);
  assert.match(result.stdout, /^Metadata: {"source":"test"}$/m);

  const invalid = run('retain', '--db', db);
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /content/);
  const emptyNumber = run('retain', 'Invalid empty number', '--importance', '', '--db', db, '--scope', 'project');
  assert.notEqual(emptyNumber.status, 0);
  assert.match(emptyNumber.stderr, /importance/);
});

test('CLI can retrieve expired memories explicitly', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-cli-'));
  const db = join(directory, 'memory.db');
  const expired = JSON.parse(run('retain', 'Expired', '--db', db, '--scope', 'project', '--expires-at', '2000-01-01T00:00:00.000Z', '--json').stdout);
  const result = run('retrieve', '--db', db, '--expires', 'expired', '--json');

  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).items[0].id, expired.id);
});

test('CLI persists global memories in the home share directory', async () => {
  const home = await mkdtemp(join(tmpdir(), 'nmnm-home-'));
  const retained = runIn(home, 'retain', 'Global preference', '--global', '--json');
  assert.equal(retained.status, 0, retained.stderr);
  const globalMemory = JSON.parse(retained.stdout);
  assert.equal(globalMemory.scope, 'global');
  await access(join(home, '.local', 'share', 'nanomneme', 'memory.db'));

  const conflict = runIn(home, 'retain', 'Global db project scope', '--global', '--scope', 'project', '--json');
  assert.notEqual(conflict.status, 0);
  assert.match(conflict.stderr, /--global requires --scope global/);

  assert.equal(JSON.parse(runIn(home, 'recall', globalMemory.id, '--global', '--json').stdout).id, globalMemory.id);
  assert.equal(JSON.parse(runIn(home, 'retrieve', 'Global', '--global', '--json').stdout).items[0].id, globalMemory.id);
  assert.equal(JSON.parse(runIn(home, 'remove', globalMemory.id, '--global', '--json').stdout).id, globalMemory.id);
  assert.equal(JSON.parse(runIn(home, 'recall', globalMemory.id, '--global', '--json').stdout), null);
});

test('CLI requires scope for custom database retains and aligns standard routes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-cli-scope-routing-'));
  const db = join(directory, 'custom.db');
  const missingScope = runIn(directory, 'retain', 'Custom scope required', '--db', db);
  const projectConflict = runIn(directory, 'retain', 'Project mismatch', '--scope', 'global');
  const custom = runIn(directory, 'retain', 'Custom global scope', '--db', db, '--scope', 'global', '--json');

  assert.notEqual(missingScope.status, 0);
  assert.match(missingScope.stderr, /--db requires --scope project or global/);
  assert.notEqual(projectConflict.status, 0);
  assert.match(projectConflict.stderr, /project database requires --scope project/);
  assert.equal(JSON.parse(custom.stdout).scope, 'global');
});

test('CLI validates normalized scopes before database selection or creation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-cli-normalized-scope-'));
  try {
    for (const scope of ['', ' ', 'GLOBAL', 'invalid']) {
      const result = runIn(directory, 'retain', 'Invalid scope', '--scope', scope);
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /scope/);
      await assert.rejects(access(join(directory, '.nanomneme')));
    }
    const conflict = runIn(directory, 'retain', 'Project mismatch', '--scope', ' global ');
    assert.equal(conflict.status, 1);
    assert.match(conflict.stderr, /project database requires --scope project/);
    await assert.rejects(access(join(directory, '.nanomneme')));
    const globalConflict = runIn(directory, 'retain', 'Global mismatch', '--global', '--scope', ' project ');
    assert.equal(globalConflict.status, 1);
    assert.match(globalConflict.stderr, /--global requires --scope global/);
    await assert.rejects(access(join(directory, '.local')));
    for (const scope of ['project', 'global']) {
      const args = scope === 'global' ? ['--global'] : [];
      const result = runIn(directory, 'retain', 'Normalized scope', ...args, '--scope', ` ${scope} `, '--json');
      assert.equal(result.status, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout).scope, scope);
    }
    const custom = runIn(directory, 'retain', 'Custom scope', '--db', join(directory, 'custom.db'), '--scope', ' global ', '--json');
    assert.equal(custom.status, 0, custom.stderr);
    assert.equal(JSON.parse(custom.stdout).scope, 'global');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('CLI keeps project defaults and rejects ambiguous database flags', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-project-'));
  const project = runIn(directory, 'retain', 'Project default', '--json');
  assert.equal(project.status, 0, project.stderr);
  assert.equal(JSON.parse(project.stdout).scope, 'project');
  await access(join(directory, '.nanomneme', 'memory.db'));
  await access(join(directory, '.nanomneme', '.gitignore'));

  const conflict = runIn(directory, 'retrieve', '--global', '--db', join(directory, 'other.db'));
  assert.notEqual(conflict.status, 0);
  assert.match(conflict.stderr, /--global cannot be combined with --db/);
});

test('CLI retrieval selects only the requested project, global, or custom database', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-store-selection-'));
  const customDb = join(directory, 'custom.db');
  const project = JSON.parse(runIn(directory, 'retain', 'Project isolation', '--json').stdout);
  const global = JSON.parse(runIn(directory, 'retain', 'Global isolation', '--global', '--json').stdout);
  const custom = JSON.parse(runIn(directory, 'retain', 'Custom isolation', '--db', customDb, '--scope', 'project', '--json').stdout);

  const projectResult = JSON.parse(runIn(directory, 'retrieve', 'isolation', '--json').stdout);
  const globalResult = JSON.parse(runIn(directory, 'retrieve', 'isolation', '--global', '--json').stdout);
  const customResult = JSON.parse(runIn(directory, 'retrieve', 'isolation', '--db', customDb, '--json').stdout);

  assert.deepEqual(projectResult.items.map(({ id, store }) => ({ id, store })), [{ id: project.id, store: 'project' }]);
  assert.deepEqual(globalResult.items.map(({ id, store }) => ({ id, store })), [{ id: global.id, store: 'global' }]);
  assert.deepEqual(customResult.items.map(({ id, store }) => ({ id, store })), [{ id: custom.id, store: 'custom' }]);
  assert.equal(runIn(directory, 'retrieve', 'isolation').stdout, `Total: 1\nproject  ${project.id}  note  Project isolation\n`);
  assert.equal(Object.hasOwn(project, 'store'), false);
  assert.equal(Object.hasOwn(JSON.parse(runIn(directory, 'recall', project.id, '--json').stdout), 'store'), false);
});

test('CLI retrieves project then global memories with --both', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-both-'));
  const project = JSON.parse(runIn(directory, 'retain', 'Project combined', '--json').stdout);
  const global = JSON.parse(runIn(directory, 'retain', 'Global combined', '--global', '--json').stdout);

  const result = runIn(directory, 'retrieve', 'combined', '--both', '--json');

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    JSON.parse(result.stdout).items.map(({ id, store }) => ({ id, store })),
    [{ id: project.id, store: 'project' }, { id: global.id, store: 'global' }],
  );
});

test('CLI paginates --both across the project-first result sequence', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-both-page-'));
  runIn(directory, 'retain', 'Project first', '--importance', '0.1');
  const projectSecond = JSON.parse(runIn(directory, 'retain', 'Project second', '--importance', '0.2', '--json').stdout);
  const globalFirst = JSON.parse(runIn(directory, 'retain', 'Global first', '--global', '--importance', '0.3', '--json').stdout);
  runIn(directory, 'retain', 'Global second', '--global', '--importance', '0.4');

  const result = runIn(directory, 'retrieve', '--both', '--order-by', 'importance', '--offset', '1', '--limit', '2', '--json');

  assert.equal(result.status, 0, result.stderr);
  const retrieved = JSON.parse(result.stdout);
  assert.equal(retrieved.total, 4);
  assert.deepEqual(
    retrieved.items.map(({ id, store }) => ({ id, store })),
    [{ id: projectSecond.id, store: 'project' }, { id: globalFirst.id, store: 'global' }],
  );
});

test('CLI keeps duplicate IDs from both stores as separate results', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-both-duplicate-'));
  const memory = JSON.parse(runIn(directory, 'retain', 'Duplicated identity', '--json').stdout);
  const exported = runIn(directory, 'export');
  const file = join(directory, 'memory.jsonl');
  await writeFile(file, exported.stdout);
  const imported = runIn(directory, 'import', file, '--global');
  assert.equal(imported.status, 0, imported.stderr);

  const result = runIn(directory, 'retrieve', 'Duplicated', '--both', '--json');

  assert.equal(result.status, 0, result.stderr);
  const retrieved = JSON.parse(result.stdout);
  assert.equal(retrieved.total, 2);
  assert.deepEqual(
    retrieved.items.map(({ id, store }) => ({ id, store })),
    [{ id: memory.id, store: 'project' }, { id: memory.id, store: 'global' }],
  );
});

test('CLI restricts --both to unambiguous retrieval', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-both-flags-'));
  const customDb = join(directory, 'custom.db');

  for (const [args, message] of [
    [['retrieve', '--both', '--global'], /--both cannot be combined with --global or --db/],
    [['retrieve', '--both', '--db', customDb], /--both cannot be combined with --global or --db/],
    [['retain', 'Invalid', '--both'], /--both is only valid with retrieve/],
  ]) {
    const result = runIn(directory, ...args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, message);
  }
});

test('CLI treats missing --both databases as empty without creating them', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-both-missing-'));

  const result = runIn(directory, 'retrieve', '--both', '--json');

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { items: [], total: 0 });
  await assert.rejects(access(join(directory, '.nanomneme', 'memory.db')));
  await assert.rejects(access(join(directory, '.local', 'share', 'nanomneme', 'memory.db')));
});

test('CLI validates --both selectors when both databases are missing', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-both-invalid-'));

  for (const [args, message] of [
    [['--limit', '0'], /limit must be an integer between 1 and 1000/],
    [['--offset', '-1'], /offset must be an integer between 0 and 1000/],
    [['--kind', 'summary'], /kind must be/],
  ]) {
    const result = runIn(directory, 'retrieve', ...args, '--both');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, message);
  }
  await assert.rejects(access(join(directory, '.nanomneme', 'memory.db')));
  await assert.rejects(access(join(directory, '.local', 'share', 'nanomneme', 'memory.db')));
});

test('CLI purge deletes expired rows and enables FTS protection without changing its output contract', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-expired-purge-'));
  const db = join(directory, 'memory.db');
  const retained = run('retain', 'Expired purge secret', '--expires-at', '2000-01-01T00:00:00.000Z', '--db', db, '--scope', 'project', '--json');
  assert.equal(retained.status, 0);
  const memory = JSON.parse(retained.stdout);
  const purged = run('remove', memory.id, '--purge', '--db', db, '--json');
  assert.equal(purged.status, 0);
  assert.equal(JSON.parse(purged.stdout).mode, 'purge');
  assert.equal(run('export', '--db', db).stdout, '{"_format":"nanomneme","_version":1}\n');
  const raw = new DatabaseSync(db, { readOnly: true });
  try {
    assert.equal(raw.prepare("SELECT v FROM memories_fts_config WHERE k = 'secure-delete'").get().v, 1);
    assert.equal(raw.prepare('SELECT COUNT(*) AS count FROM memories_fts').get().count, 0);
  } finally { raw.close(); }
});

test('CLI restores soft removals and purges with an explicit flag', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nmnm-remove-'));
  const db = join(directory, 'memory.db');
  const memory = JSON.parse(run('retain', 'Restore target', '--db', db, '--scope', 'project', '--json').stdout);
  const removed = run('remove', memory.id, '--db', db, '--json');
  assert.equal(JSON.parse(removed.stdout).mode, 'soft');

  const restored = run('retain', 'Restored target', '--id', memory.id, '--db', db, '--scope', 'project', '--json');
  assert.equal(JSON.parse(restored.stdout).content, 'Restored target');
  const purged = run('remove', memory.id, '--purge', '--db', db, '--json');
  assert.equal(JSON.parse(purged.stdout).mode, 'purge');
  const readableTarget = JSON.parse(run('retain', 'Readable purge target', '--db', db, '--scope', 'project', '--json').stdout);
  const purgedReadable = run('remove', readableTarget.id, '--purge', '--db', db);
  assert.match(purgedReadable.stdout, /^Purged: /m);
  assert.match(purgedReadable.stdout, /^Mode: purge$/m);
  assert.match(purgedReadable.stdout, /^Purged at: \d{4}-\d{2}-\d{2}T/m);

  const invalid = run('retrieve', '--purge', '--db', db);
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /--purge is only valid with remove/);
});
