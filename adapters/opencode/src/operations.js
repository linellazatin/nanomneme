import { getMemoryLogger } from './logslines.js';
import { existsSync } from 'node:fs';
import { databasePath, runMemory } from './store.js';

// Fields each tool forwards to nmnm-core, mirroring the Pi/Claude adapter tool surface.
const RETAIN_FIELDS = ['content', 'id', 'kind', 'scope', 'namespace', 'tags', 'importance', 'confidence', 'expires_at', 'metadata'];
const RETRIEVE_FIELDS = ['query', 'kind', 'scope', 'namespace', 'tags', 'expires', 'importance', 'confidence', 'order_by', 'limit', 'offset'];

export const TOOL_DEFINITIONS = [
  { name: 'retain_memory', label: 'Retain Memory', description: 'Create or explicitly patch a nanomneme memory.', fields: RETAIN_FIELDS },
  { name: 'recall_memory', label: 'Recall Memory', description: 'Read one active nanomneme memory by ID.', fields: ['id'] },
  { name: 'retrieve_memory', label: 'Retrieve Memory', description: 'Search or list active nanomneme memories.', fields: RETRIEVE_FIELDS },
  { name: 'remove_memory', label: 'Remove Memory', description: 'Soft-remove a nanomneme memory by ID.', fields: ['id'] },
];

const MAX_TOOL_RESULT_BYTES = 50 * 1024;

function preview(value) {
  if (typeof value !== 'string') return value;
  const characters = Array.from(value);
  return characters.length > 240 ? characters.slice(0, 240).join('') + '...' : value;
}

function memorySummary(memory) {
  return Object.fromEntries([
    ['id', preview(memory.id)], ['scope', preview(memory.scope)], ['kind', preview(memory.kind)],
    ['namespace', preview(memory.namespace)], ['updated_at', preview(memory.updated_at)],
    ['content_preview', preview(memory.content)],
  ].filter(([, value]) => value !== undefined));
}

function response(result) {
  const text = JSON.stringify(result);
  const originalBytes = Buffer.byteLength(text, 'utf8');
  if (originalBytes <= MAX_TOOL_RESULT_BYTES) return { text, details: result ?? {} };
  // Bound before bridge serialization: a committed write must not overflow stdout.
  const summary = {
    truncated: true, original_bytes: originalBytes, limit_bytes: MAX_TOOL_RESULT_BYTES,
    guidance: 'Only the response was truncated; stored data is complete. Narrow retrieval or use the core CLI/export for full records. Do not retry a successful create.',
  };
  if (Array.isArray(result?.items)) {
    summary.total = result.total;
    summary.returned_items = result.items.length;
    summary.items = result.items.map(memorySummary);
    while (summary.items.length && Buffer.byteLength(JSON.stringify(summary), 'utf8') > MAX_TOOL_RESULT_BYTES) summary.items.pop();
    summary.returned_items = summary.items.length;
  } else if (result?.id) summary.memory = memorySummary(result);
  return { text: JSON.stringify(summary), details: summary };
}

function input(params, fields) {
  return Object.fromEntries(fields.filter((field) => params[field] !== undefined).map((field) => [field, params[field]]));
}

function hasStore(ctx, store) {
  return existsSync(databasePath({ cwd: ctx.cwd, home: ctx.home, platform: ctx.platform, store }));
}

function retainStore(params) {
  if (params.scope === undefined) return 'project';
  const scope = typeof params.scope === 'string' ? params.scope.trim() : undefined;
  if (scope !== 'project' && scope !== 'global') throw new TypeError('scope must be project or global');
  return scope;
}

function retainInput(params) {
  const result = input(params, RETAIN_FIELDS);
  if (params.id == null && (params.metadata == null || (params.metadata && typeof params.metadata === 'object' && !Array.isArray(params.metadata)))) {
    result.metadata = { ...params.metadata, source: 'opencode' };
  }
  return result;
}

export function handleTool(name, params = {}, ctx = {}, options = {}) {
  const operations = { retain_memory: 'retain', recall_memory: 'recall', retrieve_memory: 'retrieve', remove_memory: 'remove' };
  const operation = Object.hasOwn(operations, name) ? operations[name] : undefined;
  if (!operation) throw new TypeError(`unknown nanomneme tool: ${name}`);
  const logger = options.logger ?? getMemoryLogger(ctx);
  const base = { cwd: ctx.cwd, home: ctx.home, platform: ctx.platform, store: params.store };
  const result = logger.run({ operation, session_id: options.session_id ?? null }, () => {
    if (operation === 'retain') return runMemory({ cwd: ctx.cwd, home: ctx.home, platform: ctx.platform, store: retainStore(params), operation, input: retainInput(params) });
    if (!hasStore(ctx, params.store)) return operation === 'retrieve' ? { total: 0, items: [] } : null;
    if (operation === 'retrieve') return runMemory({ ...base, operation, input: input(params, RETRIEVE_FIELDS), create: false, readOnly: true });
    return runMemory({ ...base, operation, input: operation === 'remove' ? { id: params.id, mode: 'soft' } : { id: params.id }, create: false, readOnly: operation !== 'remove' });
  });
  if (operation === 'retain' || (operation === 'remove' && result)) options.onMutation?.(operation);
  return response(result);
}
