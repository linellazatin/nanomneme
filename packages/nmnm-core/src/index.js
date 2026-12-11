import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, linkSync, mkdirSync, openSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { validateSummary, renderSummary, renderBrief } from './project-summary.js';
export { validateSummary, renderSummary, validateProjectSummary, renderProjectSummary, summaryCaptureInstructions, extractSummaryCapture } from './project-summary.js';

const DEFAULTS = Object.freeze({ kind: 'note', scope: 'project', namespace: 'default', importance: 0.5, confidence: 1 });
const KINDS = new Set(['note', 'decision', 'preference', 'fact', 'instruction']);
const SCOPES = new Set(['project', 'global']);
const ORDER_FIELDS = new Set(['id', 'created_at', 'updated_at', 'importance', 'confidence']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const IMPORT_FIELDS = ['id', 'content', 'kind', 'scope', 'namespace', 'importance', 'confidence', 'created_at', 'updated_at', 'expires_at', 'removed_at', 'metadata', 'tags'];
const SCHEMA_VERSION = 1;
const SCHEMA = `
  CREATE TABLE nmnm_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE memories (
    id TEXT PRIMARY KEY, content TEXT NOT NULL, kind TEXT NOT NULL, scope TEXT NOT NULL,
    namespace TEXT NOT NULL, importance REAL NOT NULL, confidence REAL NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, expires_at TEXT, removed_at TEXT,
    metadata TEXT NOT NULL
  ) STRICT;
  CREATE TABLE memory_tags (
    memory_id TEXT NOT NULL REFERENCES memories(id), tag TEXT NOT NULL,
    PRIMARY KEY (memory_id, tag)
  ) STRICT;
  CREATE VIRTUAL TABLE memories_fts USING fts5(content);
  INSERT INTO nmnm_meta(key, value) VALUES ('schema_version', '${SCHEMA_VERSION}');
`;
const SCHEMA_COLUMNS = {
  nmnm_meta: ['key', 'value'],
  memories: ['id', 'content', 'kind', 'scope', 'namespace', 'importance', 'confidence', 'created_at', 'updated_at', 'expires_at', 'removed_at', 'metadata'],
  memory_tags: ['memory_id', 'tag'],
  memories_fts: ['content'],
};
// JSON quoting bypasses node:sqlite TEXT reads that stop at embedded NUL.
// Preserve non-text values so verification still reports malformed storage.
function selectText(column) {
  return `CASE WHEN typeof(${column}) = 'text' THEN json_quote(${column}) ELSE ${column} END AS ${column.split('.').pop()}`;
}
function decodeText(value) { return typeof value === 'string' ? JSON.parse(value) : value; }
function decodeTextRow(row) {
  return Object.fromEntries(Object.entries(row).map(([column, value]) => [column, decodeText(value)]));
}
const MEMORY_SELECT = SCHEMA_COLUMNS.memories.map((column) => column === 'content' ? selectText('m.content') : `m.${column}`).join(', ');
const VERIFICATION_SELECT = SCHEMA_COLUMNS.memories.map(column => ['importance', 'confidence'].includes(column) ? `m.${column}` : selectText(`m.${column}`)).join(', ');
const MIGRATIONS = new Map();
// Optional and backward-readable: indexless schema-1 stores remain valid.
const LEGACY_PERFORMANCE_INDEX_NAME = 'nmnm_perf_v1_live_updated';
const SOURCE_PERFORMANCE_INDEX_NAME = 'nmnm_perf_v2_live_updated_source';
const PERFORMANCE_INDEX_NAME = 'nmnm_perf_v3_live_recency_counts';
const SOURCE_EXPRESSION = "CASE WHEN json_valid(metadata) THEN json_extract(metadata, '$.source') END";
// Canonical UTC milliseconds remain strictly ordered as epoch seconds, including years 0000–9999.
const RECENCY_EXPRESSION = "unixepoch(updated_at, 'subsec')";
const PERFORMANCE_INDEXES = new Map([
  [LEGACY_PERFORMANCE_INDEX_NAME, 'updated_at DESC, id, expires_at, namespace'],
  [SOURCE_PERFORMANCE_INDEX_NAME, `updated_at DESC, id, expires_at, namespace, ${SOURCE_EXPRESSION}`],
  [PERFORMANCE_INDEX_NAME, `${RECENCY_EXPRESSION} DESC, id, expires_at, namespace, ${SOURCE_EXPRESSION}, kind, scope, importance, confidence, removed_at`],
].map(([name, columns]) => [name, `CREATE INDEX ${name} ON memories(${columns}) WHERE removed_at IS NULL`]));

function performanceIndex(db, name = PERFORMANCE_INDEX_NAME) {
  return db.prepare('SELECT type, sql FROM sqlite_master WHERE name = ? COLLATE NOCASE').get(name);
}

function normalizedIndexSql(sql) {
  return sql?.split(/('(?:''|[^'])*')/).map((part, index) => index % 2 ? part : part.replace(/["`\[]([a-z_][a-z_0-9]*)["`\]]/gi, '$1').replace(/\s+/g, ' ').toLowerCase()).join('').trim();
}

const NORMALIZED_PERFORMANCE_INDEXES = new Map([...PERFORMANCE_INDEXES].map(([name, sql]) => [name, normalizedIndexSql(sql)]));

function matchesPerformanceIndex(index, name) {
  return index?.type === 'index' && normalizedIndexSql(index.sql) === NORMALIZED_PERFORMANCE_INDEXES.get(name);
}

function ensurePerformanceIndex(db) {
  const readIndexes = () => db.prepare('SELECT name, type, sql FROM sqlite_master WHERE name COLLATE NOCASE IN (?, ?, ?)').all(...PERFORMANCE_INDEXES.keys());
  let indexes = readIndexes();
  let current = indexes.find(index => index.name.toLowerCase() === PERFORMANCE_INDEX_NAME);
  const legacy = indexes.filter(index => index.name.toLowerCase() !== PERFORMANCE_INDEX_NAME);
  // An ordinary reopen needs neither another schema read nor definition normalization.
  if (current && (!legacy.length || !matchesPerformanceIndex(current, PERFORMANCE_INDEX_NAME) || legacy.some(index => !matchesPerformanceIndex(index, index.name.toLowerCase())))) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    // Recheck under the lock and retire only recognized older definitions.
    indexes = readIndexes();
    current = indexes.find(index => index.name.toLowerCase() === PERFORMANCE_INDEX_NAME);
    if (!current) db.exec(PERFORMANCE_INDEXES.get(PERFORMANCE_INDEX_NAME));
    if (!current || matchesPerformanceIndex(current, PERFORMANCE_INDEX_NAME)) {
      for (const index of indexes) {
        const name = index.name.toLowerCase();
        if (name !== PERFORMANCE_INDEX_NAME && matchesPerformanceIndex(index, name)) db.exec(`DROP INDEX ${name}`);
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

function text(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${name} must be a non-empty string`);
  if (!value.isWellFormed()) throw new TypeError(`${name} must contain well-formed Unicode`);
  return value.trim();
}

// Compile a small FTS5 grammar; unsupported or malformed expressions fall
// back to quoted literal terms. SQLite remains responsible for tokenization.
const BOOLEAN_OPERATOR = /^(?:AND|OR|NOT)$/i;
const SEARCHABLE_TEXT = /[\p{L}\p{N}\p{Co}_]/u;
const MAX_QUERY_DEPTH = 32;

function tokenizeQuery(value) {
  const atoms = [];
  let index = 0;
  while (index < value.length) {
    const character = value[index];
    if (/\s/.test(character)) { index += 1; continue; }
    if (character === '"') {
      index += 1;
      let phrase = '';
      let closed = false;
      while (index < value.length) {
        if (value[index] !== '"') { phrase += value[index++]; continue; }
        if (value[index + 1] === '"') { phrase += '"'; index += 2; continue; }
        index += 1;
        closed = true;
        break;
      }
      const prefix = closed && value[index] === '*';
      if (prefix) index += 1;
      atoms.push({ type: 'phrase', value: phrase, closed, prefix });
      continue;
    }
    if (character === '(' || character === ')') {
      atoms.push({ type: character === '(' ? 'open' : 'close', value: character });
      index += 1;
      continue;
    }
    let end = index;
    while (end < value.length && !/[\s"()]/.test(value[end])) end += 1;
    atoms.push({ type: 'word', value: value.slice(index, end) });
    index = end;
  }
  return atoms;
}

function queryTerm(atom, allowPrefix = true) {
  if (!['word', 'phrase'].includes(atom.type) || !SEARCHABLE_TEXT.test(atom.value)) return null;
  const prefix = allowPrefix && (atom.prefix || (atom.type === 'word' && /[\p{L}\p{N}_]\*$/u.test(atom.value)));
  const value = (prefix && atom.type === 'word' ? atom.value.slice(0, -1) : atom.value).replaceAll('\0', ' ');
  return '"' + value.replaceAll('"', '""') + '"' + (prefix ? '*' : '');
}

function nearGroup(atoms, start) {
  const phrases = [];
  let distance = null;
  let index = start + 2;
  for (; index < atoms.length && atoms[index].type !== 'close'; index += 1) {
    const atom = atoms[index];
    if (!['word', 'phrase'].includes(atom.type) || atom.closed === false) return null;
    if (atom.type === 'word' && atom.value.includes(',')) {
      const pieces = atom.value.split(',');
      if (pieces.length !== 2) return null;
      if (pieces[0]) {
        const phrase = queryTerm({ type: 'word', value: pieces[0] });
        if (!phrase) return null;
        phrases.push(phrase);
      }
      const rawDistance = pieces[1] || atoms[++index]?.value;
      if (typeof rawDistance !== 'string' || !/^\d+$/.test(rawDistance)) return null;
      distance = Number(rawDistance);
      if (!Number.isInteger(distance) || distance > 2147483647 || atoms[++index]?.type !== 'close') return null;
      break;
    }
    const phrase = queryTerm(atom);
    if (!phrase) return null;
    phrases.push(phrase);
  }
  if (atoms[index]?.type !== 'close' || phrases.length < 2) return null;
  return { value: 'NEAR(' + phrases.join(' ') + (distance === null ? '' : ', ' + distance) + ')', end: index };
}

function fts5Query(value) {
  const atoms = tokenizeQuery(value);
  const literal = () => atoms.map(atom => queryTerm(atom, false)).filter(Boolean).join(' ');
  if (atoms.some(atom => atom.closed === false)) return literal();
  const parts = [];
  let depth = 0;
  let expectingOperand = true;
  let previous = null;
  for (let index = 0; index < atoms.length; index += 1) {
    const atom = atoms[index];
    if (atom.type === 'open') {
      if (++depth > MAX_QUERY_DEPTH) return literal();
      if (!expectingOperand) parts.push('AND');
      parts.push('(');
      expectingOperand = true;
      previous = 'open';
      continue;
    }
    if (atom.type === 'close') {
      if (!depth || expectingOperand) return literal();
      depth -= 1;
      parts.push(')');
      previous = 'close';
      continue;
    }
    if (atom.type === 'word' && BOOLEAN_OPERATOR.test(atom.value)) {
      if (expectingOperand) return literal();
      parts.push(atom.value.toUpperCase());
      expectingOperand = true;
      previous = 'operator';
      continue;
    }
    let term;
    if (atom.type === 'word' && /^NEAR$/i.test(atom.value) && atoms[index + 1]?.type === 'open') {
      const near = nearGroup(atoms, index);
      if (!near) return literal();
      term = near.value;
      index = near.end;
    } else term = queryTerm(atom);
    if (!term) continue;
    if (!expectingOperand && previous === 'close') parts.push('AND');
    parts.push(term);
    expectingOperand = false;
    previous = 'term';
  }
  return depth || expectingOperand ? literal() : parts.join(' ');
}

function kind(value) {
  const normalized = text(value, 'kind');
  if (!KINDS.has(normalized)) throw new TypeError('kind must be note, decision, preference, fact, or instruction');
  return normalized;
}

function scope(value) {
  const normalized = text(value, 'scope');
  if (!SCOPES.has(normalized)) throw new TypeError('scope must be project or global');
  return normalized;
}

function slug(value, name) {
  const normalized = text(value, name);
  if (!SLUG.test(normalized)) throw new TypeError(`${name} must be a lowercase kebab-case slug`);
  return normalized;
}

function memoryId(value) {
  const normalized = text(value, 'id');
  if (!UUID.test(normalized)) throw new TypeError('id must be a UUID generated by nanomneme');
  return normalized;
}

function score(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(`${name} must be a number between 0 and 1`);
  return value;
}

function date(value, name) {
  if (value == null) return null;
  const timestamp = typeof value === 'string' && TIMESTAMP.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(timestamp) || new Date(timestamp).toISOString() !== value) throw new TypeError(`${name} must be a UTC ISO-8601 timestamp`);
  return value;
}

function metadata(value, allowDefault = true) {
  if (value == null && allowDefault) return {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('metadata must be a JSON object');
  try {
    return JSON.parse(JSON.stringify(value, function (_key, item) {
      const original = this[_key];
      const type = typeof original;
      if (original === undefined || ['bigint', 'function', 'symbol'].includes(type) || (type === 'number' && !Number.isFinite(original))) throw new TypeError();
      if (original && type === 'object' && (typeof original.toJSON === 'function' || (!Array.isArray(original) && ![Object.prototype, null].includes(Object.getPrototypeOf(original))))) throw new TypeError();
      return item;
    }));
  } catch {
    throw new TypeError('metadata must contain only JSON values');
  }
}

function tags(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new TypeError('tags must be an array of non-empty strings');
  return [...new Set(value.map((tag) => slug(tag, 'tag')))].sort();
}

function list(value, name) {
  if (value == null) return [];
  return [...new Set((Array.isArray(value) ? value : [value]).map((item) => text(item, name)))];
}

function range(value, name) {
  if (value == null) return [];
  if (typeof value === 'number') return [['=', score(value, name)]];
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${name} must be a number or range object`);
  const operators = { gt: '>', gte: '>=', lt: '<', lte: '<=' };
  const entries = Object.entries(value);
  if (!entries.length || entries.some(([key]) => !Object.hasOwn(operators, key))) throw new TypeError(`${name} range has unsupported operator`);
  return entries.map(([key, item]) => [operators[key], score(item, name)]);
}

function integer(value, name, fallback, minimum) {
  if (value == null) return fallback;
  if (!Number.isInteger(value) || value < minimum || value > 1000) throw new RangeError(`${name} must be an integer between ${minimum} and 1000`);
  return value;
}

function schemaVersion(db) {
  const meta = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'nmnm_meta'").get();
  if (!meta) throw new Error('database is not a versioned nanomneme database');
  const row = db.prepare(`SELECT ${selectText('value')} FROM nmnm_meta WHERE key = 'schema_version'`).get();
  const value = row ? decodeText(row.value) : undefined;
  if (!row || !/^[1-9]\d*$/.test(value)) throw new Error('database has an invalid nanomneme schema_version');
  return Number(value);
}

function migrate(db, version) {
  let current = version;
  while (current < SCHEMA_VERSION) {
    const migration = MIGRATIONS.get(current);
    if (!migration) throw new Error(`database schema version ${current} has no migration path to ${SCHEMA_VERSION}`);
    db.exec('BEGIN IMMEDIATE');
    try {
      migration(db);
      current += 1;
      db.prepare("UPDATE nmnm_meta SET value = ? WHERE key = 'schema_version'").run(String(current));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return current;
}

function issueReporter() {
  const issues = new Map();
  return {
    add(code, id = null) {
      const issue = issues.get(code) ?? { code, count: 0, ids: [] };
      issue.count += 1;
      if (id != null) issue.ids.push(String(id));
      issues.set(code, issue);
    },
    list() {
      return [...issues.values()]
        .map((issue) => ({ ...issue, ids: [...new Set(issue.ids)].sort() }))
        .sort((left, right) => left.code.localeCompare(right.code));
    },
  };
}

function mutationTimestamp(memory) {
  const previous = Date.parse(date(memory.updated_at, 'updated_at'));
  const created = Date.parse(date(memory.created_at, 'created_at'));
  const next = Math.max(Date.now(), previous + 1, created);
  if (!Number.isFinite(next) || next > 253402300799999) throw new RangeError('memory timestamp cannot advance within the supported UTC range');
  return date(new Date(next).toISOString(), 'updated_at');
}

function importedRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('import records must be objects');
  const unknown = Object.keys(value).find((field) => !IMPORT_FIELDS.includes(field));
  if (unknown) throw new TypeError(`import record has unknown field ${unknown}`);
  for (const field of IMPORT_FIELDS) {
    if (!Object.hasOwn(value, field)) throw new TypeError(`import record is missing ${field}`);
  }
  const createdAt = date(value.created_at, 'created_at');
  const updatedAt = date(value.updated_at, 'updated_at');
  if (!createdAt || !updatedAt) throw new TypeError('import record timestamps are required');
  if (updatedAt < createdAt) throw new TypeError('updated_at must not precede created_at');
  const record = {
    id: memoryId(value.id),
    content: text(value.content, 'content'),
    kind: kind(value.kind),
    scope: scope(value.scope),
    namespace: slug(value.namespace, 'namespace'),
    importance: score(value.importance, 'importance'),
    confidence: score(value.confidence, 'confidence'),
    created_at: createdAt,
    updated_at: updatedAt,
    expires_at: date(value.expires_at, 'expires_at'),
    removed_at: date(value.removed_at, 'removed_at'),
    metadata: metadata(value.metadata, false),
    tags: tags(value.tags),
  };
  for (const field of ['id', 'content', 'kind', 'scope', 'namespace']) {
    if (record[field] !== value[field]) throw new TypeError(`${field} must already be canonical`);
  }
  if (record.tags.length !== value.tags.length || record.tags.some((tag, index) => tag !== value.tags[index])) throw new TypeError('tags must already be canonical');
  return record;
}

function createDatabase(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (basename(path) === 'memory.db' && basename(dirname(path)) === '.nanomneme') {
    const temporaryIgnore = join(dirname(path), `.nmnm-${randomUUID()}.tmp`);
    const descriptor = openSync(temporaryIgnore, 'wx', 0o600);
    try {
      try { writeFileSync(descriptor, '*\n'); } finally { closeSync(descriptor); }
      try { linkSync(temporaryIgnore, join(dirname(path), '.gitignore')); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    } finally { unlinkSync(temporaryIgnore); }
  }
  const temporary = join(dirname(path), `.nmnm-${randomUUID()}.tmp`);
  closeSync(openSync(temporary, 'wx', 0o600));
  try {
    const db = new DatabaseSync(temporary);
    try {
      db.exec('PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; BEGIN IMMEDIATE;');
      db.exec(SCHEMA);
      db.exec('COMMIT');
    } finally { db.close(); }
    // Publish a complete, closed database without replacing another creator.
    try { linkSync(temporary, path); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      // A dangling symlink also yields EEXIST; SQLite must not create its target.
      statSync(path);
    }
  } catch (error) {
    if (/fts5/i.test(error.message)) throw new Error('SQLite FTS5 support is required', { cause: error });
    throw error;
  } finally { unlinkSync(temporary); }
}

export function open(path, { create = true, readOnly = false } = {}) {
  text(path, 'path');
  if (typeof create !== 'boolean') throw new TypeError('create must be a boolean');
  if (typeof readOnly !== 'boolean') throw new TypeError('readOnly must be a boolean');
  let permissionsPath = null;
  const fresh = !existsSync(path);
  if (fresh && (!create || readOnly)) throw new Error(`database does not exist: ${path}`);
  if (fresh && path !== ':memory:') {
    createDatabase(path);
  }
  const db = new DatabaseSync(path, { readOnly });
  try {
    if (path !== ':memory:') permissionsPath = db.prepare('PRAGMA database_list').all().find(({ name }) => name === 'main').file;
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    if (!readOnly) {
      db.exec('PRAGMA secure_delete = ON');
      if (db.prepare('PRAGMA secure_delete').get().secure_delete !== 1) throw new Error('SQLite secure_delete support is required for writes');
    }
    const version = path === ':memory:' ? (db.exec(SCHEMA), SCHEMA_VERSION) : schemaVersion(db);
    if (version > SCHEMA_VERSION) throw new Error(`database schema version ${version} is newer than this version of nanomneme`);
    if (readOnly && version < SCHEMA_VERSION) throw new Error(`database schema version ${version} requires migration before read-only use`);
    if (!readOnly) {
      migrate(db, version);
      ensurePerformanceIndex(db);
    }
  } catch (error) {
    db.close();
    if (fresh && /fts5/i.test(error.message)) throw new Error('SQLite FTS5 support is required', { cause: error });
    throw error;
  }

  const active = 'm.removed_at IS NULL AND (m.expires_at IS NULL OR m.expires_at > ?)';
  const hydrate = (row, memoryTags = db.prepare('SELECT tag FROM memory_tags WHERE memory_id = ? ORDER BY tag').all(row.id).map(({ tag }) => tag)) => {
    const memory = { ...row, content: decodeText(row.content), metadata: JSON.parse(row.metadata), tags: memoryTags };
    if (memory.score == null) delete memory.score;
    return memory;
  };
  const hydrateMany = (rows) => {
    const tagsById = new Map();
    for (let offset = 0; offset < rows.length; offset += 500) {
      const ids = rows.slice(offset, offset + 500).map(row => row.id);
      const memoryTags = db.prepare(`SELECT memory_id, tag FROM memory_tags WHERE memory_id IN (${ids.map(() => '?').join(', ')}) ORDER BY memory_id, tag`).all(...ids);
      for (const { memory_id, tag } of memoryTags) {
        if (!tagsById.has(memory_id)) tagsById.set(memory_id, []);
        tagsById.get(memory_id).push(tag);
      }
    }
    return rows.map(row => hydrate(row, tagsById.get(row.id) ?? []));
  };
  const read = (id, activeOnly = true) => {
    const targetId = memoryId(id);
    const row = activeOnly
      ? db.prepare(`SELECT ${MEMORY_SELECT} FROM memories m WHERE m.id = ? AND ${active}`).get(targetId, new Date().toISOString())
      : db.prepare(`SELECT ${MEMORY_SELECT} FROM memories m WHERE m.id = ?`).get(targetId);
    return row ? hydrate(row) : null;
  };
  const transaction = (work, mode = 'IMMEDIATE') => {
    db.exec(`BEGIN ${mode}`);
    try {
      if (mode === 'IMMEDIATE') {
        // Persist FTS protection within the mutation, not during read-only opens.
        // Unsupported FTS5 runtimes fail the transaction rather than skip it.
        const protection = db.prepare("SELECT v FROM memories_fts_config WHERE k = 'secure-delete'").get();
        if (protection?.v !== 1) db.exec("INSERT INTO memories_fts(memories_fts, rank) VALUES('secure-delete', 1)");
      }
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      // SQLite may already have rolled back; preserve the original failure.
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
  };
  const writeTags = (id, nextTags) => {
    db.prepare('DELETE FROM memory_tags WHERE memory_id = ?').run(id);
    const insert = db.prepare('INSERT INTO memory_tags(memory_id, tag) VALUES (?, ?)');
    for (const tag of nextTags) insert.run(id, tag);
  };
  const syncFts = (id, content) => {
    const { rowid } = db.prepare('SELECT rowid FROM memories WHERE id = ?').get(id);
    db.prepare('DELETE FROM memories_fts WHERE rowid = ?').run(rowid);
    db.prepare('INSERT INTO memories_fts(rowid, content) VALUES (?, ?)').run(rowid, content);
  };

  // The same mutation body is reused under retainSummary's target-check lock.
  const retain = (input, runTransaction = transaction) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('retain input must be an object');
    const values = Object.fromEntries(['id', 'content', 'kind', 'scope', 'namespace', 'importance', 'confidence', 'expires_at', 'metadata', 'tags']
      .map((field) => [field, input[field]]));
    const id = values.id == null ? null : memoryId(values.id);
    const normalized = {
      content: values.content === undefined ? undefined : text(values.content, 'content'),
      kind: values.kind === undefined ? undefined : kind(values.kind),
      scope: values.scope === undefined ? undefined : scope(values.scope),
      namespace: values.namespace === undefined ? undefined : slug(values.namespace, 'namespace'),
      importance: values.importance === undefined ? undefined : score(values.importance, 'importance'),
      confidence: values.confidence === undefined ? undefined : score(values.confidence, 'confidence'),
      expires_at: values.expires_at === undefined ? undefined : date(values.expires_at, 'expires_at'),
      metadata: values.metadata === undefined ? undefined : metadata(values.metadata),
      tags: values.tags === undefined ? undefined : tags(values.tags),
    };
    const patch = Object.fromEntries(Object.entries(normalized).filter(([, value]) => value !== undefined));
    if (id !== null) {
      return runTransaction(() => {
        const current = read(id, false);
        if (!current) throw new RangeError(`memory ${id} does not exist`);
        const next = { ...current, ...patch };
        const now = mutationTimestamp(current);
        db.prepare(`UPDATE memories SET content = ?, kind = ?, scope = ?, namespace = ?, importance = ?, confidence = ?, updated_at = ?, expires_at = ?, removed_at = NULL, metadata = ? WHERE id = ?`)
          .run(next.content, next.kind, next.scope, next.namespace, next.importance, next.confidence, now, next.expires_at, JSON.stringify(next.metadata), id);
        if (next.tags.length !== current.tags.length || next.tags.some((tag, index) => tag !== current.tags[index])) writeTags(id, next.tags);
        if (current.removed_at != null || next.content !== current.content) syncFts(id, next.content);
        return read(id, false);
      });
    }

    const next = { ...DEFAULTS, expires_at: null, metadata: {}, tags: [], ...patch };
    text(next.content, 'content');
    const newId = randomUUID();
    return runTransaction(() => {
      const now = date(new Date().toISOString(), 'created_at');
      db.prepare(`INSERT INTO memories (id, content, kind, scope, namespace, importance, confidence, created_at, updated_at, expires_at, removed_at, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`)
        .run(newId, next.content, next.kind, next.scope, next.namespace, next.importance, next.confidence, now, now, next.expires_at, JSON.stringify(next.metadata));
      writeTags(newId, next.tags);
      syncFts(newId, next.content);
      return read(newId, false);
    });
  };

  const remove = ({ id, mode = 'soft' }, runTransaction = transaction) => {
    if (!['soft', 'purge'].includes(mode)) throw new TypeError('mode must be soft or purge');
    const targetId = memoryId(id);
    return runTransaction(() => {
      const memory = read(targetId, mode === 'soft');
      if (!memory) return null;
      const timestamp = mode === 'soft' ? mutationTimestamp(memory) : new Date().toISOString();
      db.prepare('DELETE FROM memories_fts WHERE rowid = (SELECT rowid FROM memories WHERE id = ?)').run(memory.id);
      if (mode === 'purge') {
        db.prepare('DELETE FROM memory_tags WHERE memory_id = ?').run(memory.id);
        db.prepare('DELETE FROM memories WHERE id = ?').run(memory.id);
      } else {
        db.prepare('UPDATE memories SET removed_at = ?, updated_at = ? WHERE id = ?').run(timestamp, timestamp, memory.id);
      }
      return mode === 'purge'
        ? { id: memory.id, mode, purged_at: timestamp }
        : { id: memory.id, mode, removed_at: timestamp };
    });
  };

  return {
    retain(input) { return retain(input); },

    retainSummary(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['summary', 'id', 'source', 'capture_id'].includes(key))) throw new TypeError('Invalid retainSummary input');
      const summary = validateSummary(input.summary);
      const content = renderSummary(summary);
      const id = input.id === undefined ? undefined : memoryId(input.id);
      if (id !== undefined && (input.source !== undefined || input.capture_id !== undefined)) throw new TypeError('Summary attribution and capture receipts are create-only');
      const source = slug(input.source === undefined ? 'cli' : input.source, 'source');
      const captureId = input.capture_id === undefined ? undefined : memoryId(input.capture_id);
      return transaction(() => {
        if (id === undefined) {
          if (captureId) {
            const receipt = db.prepare("SELECT id FROM memories WHERE json_extract(metadata, '$.summary_capture.id') = ? LIMIT 1").get(captureId);
            if (receipt) {
              const current = read(receipt.id, false);
              let storedSummary;
              try { storedSummary = validateSummary(current.metadata.summary); } catch { /* An invalid stored payload conflicts with the receipt. */ }
              if (current.kind !== 'note' || current.scope !== 'project' || current.namespace !== 'project-summary' || current.metadata.source !== source || current.content !== content || JSON.stringify(storedSummary) !== JSON.stringify(summary)) throw new RangeError('Summary capture receipt conflicts with an existing record');
              return current;
            }
          }
          return retain({ content, kind: 'note', scope: 'project', namespace: 'project-summary', metadata: { source, summary, ...(captureId ? { summary_capture: { id: captureId } } : {}) } }, work => work());
        }
        const current = read(id);
        if (!current || current.kind !== 'note' || current.scope !== 'project' || current.namespace !== 'project-summary'
          || !['nanomneme/project-summary', 'nanomneme/native-compaction-summary'].includes(current.metadata.summary?.format) || current.metadata.summary?.format_version !== 1) throw new RangeError('Target must be an active supported project summary');
        if (current.metadata.summary.format !== summary.format) throw new RangeError('Summary update cannot change format');
        return retain({ id, content, metadata: { ...current.metadata, summary } }, work => work());
      });
    },

    brief({ budget = 1000 } = {}) {
      if (!Number.isSafeInteger(budget) || budget < 0) throw new TypeError('Brief budget must be a nonnegative safe integer');
      return transaction(() => {
        const records = [];
        let skippedInvalid = 0;
        const rows = db.prepare(`SELECT m.id, ${selectText('m.content')}, m.metadata FROM memories m
          WHERE m.kind = 'note' AND m.scope = 'project' AND m.namespace = 'project-summary' AND ${active}
          ORDER BY CASE WHEN json_valid(m.metadata) THEN json_extract(m.metadata, '$.summary.as_of') END DESC, m.id ASC`);
        for (const row of rows.iterate(new Date().toISOString())) {
          const content = decodeText(row.content);
          let summary;
          try {
            summary = validateSummary(JSON.parse(row.metadata).summary);
            if (renderSummary(summary) !== content) throw new TypeError('Summary content does not match metadata');
          } catch { skippedInvalid += 1; continue; }
          if (summary.state?.status === 'superseded') continue;
          records.push({ id: row.id, content, summary });
          if (records.length === 5) break;
        }
        return renderBrief(records, budget, skippedInvalid);
      }, 'DEFERRED');
    },

    recall({ id }) {
      const targetId = memoryId(id);
      return transaction(() => read(targetId), 'DEFERRED');
    },

    retrieve(selector = {}) {
      if (!selector || typeof selector !== 'object' || Array.isArray(selector)) throw new TypeError('retrieve selector must be an object');
      const rawQuery = selector.query == null ? null : text(selector.query, 'query');
      const query = rawQuery == null ? null : fts5Query(rawQuery);
      const unmatched = rawQuery != null && query === '';
      const source = selector.source == null ? null : text(selector.source, 'source');
      const limit = integer(selector.limit, 'limit', 20, 1);
      const offset = integer(selector.offset, 'offset', 0, 0);
      const expires = selector.expires ?? 'active';
      if (!['active', 'expired', 'any'].includes(expires)) throw new TypeError('expires must be active, expired, or any');
      const where = ['m.removed_at IS NULL'];
      const parameters = [];
      if (expires === 'active') {
        where.push('(m.expires_at IS NULL OR m.expires_at > ?)');
        parameters.push(new Date().toISOString());
      } else if (expires === 'expired') {
        where.push('m.expires_at IS NOT NULL AND m.expires_at <= ?');
        parameters.push(new Date().toISOString());
      }
      const join = query ? 'JOIN memories_fts ON memories_fts.rowid = m.rowid' : '';
      if (query) { where.push('memories_fts MATCH ?'); parameters.push(query); }
      // Keep FTS source filtering on its original expression so the source index cannot
      // displace MATCH as the candidate driver without statistics on a new store.
      if (source) { where.push(`${query ? "json_extract(m.metadata, '$.source')" : SOURCE_EXPRESSION} = ?`); parameters.push(source); }
      let preferCountIndex = !query;
      for (const [field, value] of [['kind', selector.kind], ['scope', selector.scope], ['namespace', selector.namespace]]) {
        const values = list(value, field);
        if (field === 'kind') values.forEach(kind);
        if (field === 'scope') values.forEach(scope);
        if (field === 'namespace') values.forEach((value) => slug(value, 'namespace'));
        if (field !== 'namespace' && values.length) preferCountIndex = false;
        if (values.length) { where.push(`m.${field} IN (${values.map(() => '?').join(', ')})`); parameters.push(...values); }
      }
      const wantedTags = tags(selector.tags);
      if (wantedTags.length) {
        preferCountIndex = false;
        where.push(`m.id IN (SELECT memory_id FROM memory_tags WHERE tag IN (${wantedTags.map(() => '?').join(', ')}) GROUP BY memory_id HAVING COUNT(DISTINCT tag) = ?)`);
        parameters.push(...wantedTags, wantedTags.length);
      }
      for (const [field, value] of [['importance', selector.importance], ['confidence', selector.confidence]]) {
        for (const [operator, target] of range(value, field)) { preferCountIndex = false; where.push(`m.${field} ${operator} ?`); parameters.push(target); }
      }
      const orderBy = selector.order_by ?? (query ? 'relevance' : 'updated_at');
      const ordering = orderBy === 'relevance' && rawQuery != null
        ? 'score ASC, m.importance DESC, m.id ASC'
        : ORDER_FIELDS.has(orderBy)
          ? `m.${orderBy} ${orderBy === 'updated_at' ? 'DESC' : 'ASC'}, m.id ASC`
          : null;
      if (!ordering) throw new TypeError('order_by must be relevance, id, created_at, updated_at, importance, or confidence');
      const condition = where.join(' AND ');
      if (unmatched) return { total: 0, items: [] };
      return transaction(() => {
        const currentIndex = matchesPerformanceIndex(performanceIndex(db), PERFORMANCE_INDEX_NAME);
        // Keep the original recency/namespace/source hints: SQLite can mis-cost
        // expression coverage after ANALYZE. Newly covered filters retain planner choice.
        const countIndexName = preferCountIndex && (currentIndex ? PERFORMANCE_INDEX_NAME
          : matchesPerformanceIndex(performanceIndex(db, SOURCE_PERFORMANCE_INDEX_NAME), SOURCE_PERFORMANCE_INDEX_NAME) ? SOURCE_PERFORMANCE_INDEX_NAME : null);
        const countIndex = countIndexName ? `INDEXED BY ${countIndexName}` : '';
        const pageOrdering = currentIndex && orderBy === 'updated_at' ? `${RECENCY_EXPRESSION} DESC, m.id ASC` : ordering;
        const total = db.prepare(`SELECT COUNT(*) AS total FROM memories m ${countIndex} ${join} WHERE ${condition}`).get(...parameters).total;
        const rows = db.prepare(`SELECT ${MEMORY_SELECT}, ${query ? 'bm25(memories_fts) AS score' : 'NULL AS score'} FROM memories m ${join} WHERE ${condition} ORDER BY ${pageOrdering} LIMIT ? OFFSET ?`)
          .all(...parameters, limit, offset);
        return { total, items: hydrateMany(rows) };
      }, 'DEFERRED');
    },

    export() {
      return transaction(() => hydrateMany(db.prepare(`SELECT ${MEMORY_SELECT} FROM memories m ORDER BY m.id`).all()), 'DEFERRED');
    },

    import(records) {
      if (!Array.isArray(records)) throw new TypeError('import records must be an array');
      const next = records.map(importedRecord);
      const ids = new Set();
      for (const record of next) {
        if (ids.has(record.id)) throw new RangeError(`import contains duplicate id ${record.id}`);
        ids.add(record.id);
      }
      transaction(() => {
        for (const record of next) {
          if (db.prepare('SELECT 1 FROM memories WHERE id = ?').get(record.id)) throw new RangeError(`memory ${record.id} already exists`);
        }
        for (const record of next) {
          db.prepare(`INSERT INTO memories (id, content, kind, scope, namespace, importance, confidence, created_at, updated_at, expires_at, removed_at, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(record.id, record.content, record.kind, record.scope, record.namespace, record.importance, record.confidence, record.created_at, record.updated_at, record.expires_at, record.removed_at, JSON.stringify(record.metadata));
          writeTags(record.id, record.tags);
          if (record.removed_at == null) syncFts(record.id, record.content);
        }
      });
      return { imported: next.length };
    },

    rebuildFts() {
      return transaction(() => {
        const ftsSchema = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'memories_fts'").get();
        if (!ftsSchema || !/^CREATE VIRTUAL TABLE\s+memories_fts\s+USING\s+fts5\b/i.test(ftsSchema.sql)) throw new Error('a valid SQLite FTS5 table is required to rebuild FTS');
        const rebuilt = db.prepare('SELECT COUNT(*) AS count FROM memories WHERE removed_at IS NULL').get().count;
        db.exec('DELETE FROM memories_fts');
        db.exec('INSERT INTO memories_fts(rowid, content) SELECT rowid, content FROM memories WHERE removed_at IS NULL');
        return { mode: 'rebuild-fts', rebuilt };
      });
    },

    verify() {
      return transaction(() => {
        const report = issueReporter();
        for (const name of PERFORMANCE_INDEXES.keys()) {
          const index = performanceIndex(db, name);
          if (index && !matchesPerformanceIndex(index, name)) report.add('performance_index', name);
        }
        if (permissionsPath !== null && process.platform !== 'win32') {
          for (const [label, suffix] of [['database', ''], ['journal', '-journal'], ['wal', '-wal'], ['shm', '-shm']]) {
            try {
              if (statSync(`${permissionsPath}${suffix}`).mode & 0o077) report.add('file_permissions', label);
            } catch (error) {
              if (error.code !== 'ENOENT' || suffix === '') throw error;
            }
          }
        }
        const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(({ name }) => name);
        const tableColumns = new Map();
        for (const [table, columns] of Object.entries(SCHEMA_COLUMNS)) {
          if (!tables.includes(table)) {
            report.add('schema_missing', table);
            continue;
          }
          const actual = db.prepare(`PRAGMA table_info(${table})`).all().map(({ name }) => name);
          tableColumns.set(table, actual);
          if (actual.length !== columns.length || columns.some((column, index) => actual[index] !== column)) report.add('schema_columns', table);
        }
        const ftsSchema = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'memories_fts'").get();
        const validFts = ftsSchema && /^CREATE VIRTUAL TABLE\s+memories_fts\s+USING\s+fts5\b/i.test(ftsSchema.sql);
        if (ftsSchema && !validFts) report.add('schema_fts', 'memories_fts');
        // Open an FTS cursor in this snapshot before its integrity callback runs.
        // Otherwise another connection's writes can leave FTS using cached segments.
        if (validFts) db.prepare('SELECT rowid FROM memories_fts LIMIT 1').get();
        for (const row of db.prepare('PRAGMA integrity_check').all()) {
          const value = Object.values(row)[0];
          if (value !== 'ok') report.add('sqlite_integrity');
        }
        for (const row of db.prepare('PRAGMA foreign_key_check').all()) report.add('foreign_key', `${row.table}:${row.rowid}`);

        const hasColumns = (table) => SCHEMA_COLUMNS[table].every((column) => tableColumns.get(table)?.includes(column));
        const memories = hasColumns('memories')
          ? db.prepare(`SELECT m.rowid, ${VERIFICATION_SELECT} FROM memories m ORDER BY m.id`).all().map(decodeTextRow)
          : [];
        for (const memory of memories) {
          try {
            if (memoryId(memory.id) !== memory.id
              || text(memory.content, 'content') !== memory.content
              || kind(memory.kind) !== memory.kind
              || scope(memory.scope) !== memory.scope
              || slug(memory.namespace, 'namespace') !== memory.namespace) throw new TypeError('memory fields must already be canonical');
            score(memory.importance, 'importance');
            score(memory.confidence, 'confidence');
            const createdAt = date(memory.created_at, 'created_at');
            const updatedAt = date(memory.updated_at, 'updated_at');
            if (updatedAt < createdAt) throw new TypeError('updated_at must not precede created_at');
            date(memory.expires_at, 'expires_at');
            date(memory.removed_at, 'removed_at');
            metadata(JSON.parse(memory.metadata), false);
          } catch {
            report.add('memory_field', memory.id);
          }
        }
        if (hasColumns('memory_tags')) {
          for (const tag of db.prepare(`SELECT ${selectText('memory_id')}, ${selectText('tag')} FROM memory_tags ORDER BY memory_id, tag`).all().map(decodeTextRow)) {
            try {
              if (memoryId(tag.memory_id) !== tag.memory_id || slug(tag.tag, 'tag') !== tag.tag) throw new TypeError('tag fields must already be canonical');
            } catch { report.add('tag_field', tag.memory_id); }
          }
        }
        if (validFts && hasColumns('memories_fts') && hasColumns('memories')) {
          const fts = new Map(db.prepare(`SELECT rowid, ${selectText('content')} FROM memories_fts`).all().map(row => [row.rowid, decodeTextRow(row)]));
          for (const memory of memories) {
            const indexed = fts.get(memory.rowid);
            fts.delete(memory.rowid);
            if (memory.removed_at != null && indexed) report.add('fts_removed', memory.id);
            else if (memory.removed_at == null && !indexed) report.add('fts_missing', memory.id);
            else if (indexed && indexed.content !== memory.content) report.add('fts_mismatch', memory.id);
          }
          for (const rowid of fts.keys()) report.add('fts_orphan', rowid);
        }
        const issues = report.list();
        return { ok: issues.length === 0, schema_version: SCHEMA_VERSION, issues };
      }, 'DEFERRED');
    },

    remove(input) { return remove(input); },

    removeSummary(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'id')) throw new TypeError('removeSummary accepts only an id');
      const targetId = memoryId(input.id);
      return transaction(() => {
        const current = read(targetId);
        if (!current) return null;
        if (current.kind !== 'note' || current.scope !== 'project' || current.namespace !== 'project-summary'
          || !['nanomneme/project-summary', 'nanomneme/native-compaction-summary'].includes(current.metadata.summary?.format) || current.metadata.summary?.format_version !== 1) throw new RangeError('Target must be an active supported project summary');
        return remove({ id: targetId }, work => work());
      });
    },

    close() { db.close(); },
  };
}
