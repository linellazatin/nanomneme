export const MAX_TOOL_RESULT_BYTES = 50 * 1024;
const PREVIEW_CHARACTERS = 240;
const GUIDANCE = 'Result exceeded the Pi tool-output limit. Narrow retrieval filters/limit or use nmnm CLI for complete inspection.';

export function toolOutputSchemas(Type) {
  const nullableText = () => Type.Union([Type.String(), Type.Null()]);
  const memory = Type.Object({
    id: Type.String(), content: Type.String(), kind: Type.String(),
    scope: Type.Union([Type.Literal('project'), Type.Literal('global')]),
    namespace: Type.String(), tags: Type.Array(Type.String()),
    importance: Type.Number(), confidence: Type.Number(),
    created_at: Type.String(), updated_at: Type.String(),
    expires_at: nullableText(), removed_at: nullableText(),
    metadata: Type.Object({}, { additionalProperties: true }),
  }, { additionalProperties: false });
  const retrievedMemory = Type.Object({ ...memory.properties, score: Type.Optional(Type.Number()) }, { additionalProperties: false });
  const preview = Type.Object(Object.fromEntries(
    ['id', 'scope', 'kind', 'namespace', 'updated_at', 'content_preview'].map(field => [field, Type.Optional(Type.String())]),
  ), { additionalProperties: false });
  const count = () => Type.Integer({ minimum: 0 });
  const truncated = Type.Object({
    truncated: Type.Literal(true), original_bytes: count(), limit_bytes: Type.Literal(MAX_TOOL_RESULT_BYTES),
    guidance: Type.String(), memory: Type.Optional(preview), total: Type.Optional(count()),
    returned_items: Type.Optional(count()), items: Type.Optional(Type.Array(preview)),
  }, { additionalProperties: false });
  return {
    retain: Type.Union([memory, truncated]),
    recall: Type.Union([memory, Type.Null(), truncated]),
    retrieve: Type.Union([Type.Object({ total: count(), items: Type.Array(retrievedMemory) }, { additionalProperties: false }), truncated]),
    remove: Type.Union([Type.Object({ id: Type.String(), mode: Type.Literal('soft'), removed_at: Type.String() }, { additionalProperties: false }), Type.Null(), truncated]),
  };
}

function bytes(value) {
  return Buffer.byteLength(value, 'utf8');
}

function preview(value) {
  if (typeof value !== 'string') return undefined;
  const characters = Array.from(value);
  return characters.length > PREVIEW_CHARACTERS
    ? `${characters.slice(0, PREVIEW_CHARACTERS).join('')}...`
    : value;
}

function memorySummary(memory) {
  return Object.fromEntries([
    ['id', preview(memory?.id)],
    ['scope', preview(memory?.scope)],
    ['kind', preview(memory?.kind)],
    ['namespace', preview(memory?.namespace)],
    ['updated_at', preview(memory?.updated_at)],
    ['content_preview', preview(memory?.content)],
  ].filter(([, value]) => value !== undefined));
}

function diagnostics(originalBytes, extra = {}) {
  return {
    truncated: true,
    original_bytes: originalBytes,
    limit_bytes: MAX_TOOL_RESULT_BYTES,
    ...extra,
    guidance: GUIDANCE,
  };
}

function boundedSummary(result, originalBytes) {
  if (result && typeof result === 'object' && Array.isArray(result.items) && Number.isFinite(result.total)) {
    const base = diagnostics(originalBytes, {
      total: result.total,
      returned_items: result.items.length,
      items: result.items.map(memorySummary),
    });
    while (base.items.length && bytes(JSON.stringify(base)) > MAX_TOOL_RESULT_BYTES) base.items.pop();
    base.returned_items = base.items.length;
    return base;
  }
  if (result && typeof result === 'object' && typeof result.id === 'string') {
    return diagnostics(originalBytes, { memory: memorySummary(result) });
  }
  return diagnostics(originalBytes);
}

export function toolResponse(result) {
  const original = JSON.stringify(result);
  const originalBytes = bytes(original);
  if (originalBytes <= MAX_TOOL_RESULT_BYTES) {
    return {
      content: [{ type: 'text', text: original }],
      structuredContent: JSON.parse(original),
      details: { truncated: false, originalBytes, limitBytes: MAX_TOOL_RESULT_BYTES },
    };
  }

  let summary = JSON.stringify(boundedSummary(result, originalBytes));
  if (bytes(summary) > MAX_TOOL_RESULT_BYTES) summary = JSON.stringify(diagnostics(originalBytes));
  return {
    content: [{ type: 'text', text: summary }],
    structuredContent: JSON.parse(summary),
    details: { truncated: true, originalBytes, limitBytes: MAX_TOOL_RESULT_BYTES },
  };
}
