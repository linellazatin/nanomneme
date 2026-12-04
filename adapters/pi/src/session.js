import { existsSync } from 'node:fs';
import { CURSOR_MARKER, matchesKey, truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';

import { buildMemoryIndex, captureAvailability, pin, piAgentDir, pinsPath, readPins, readSettings, settingsPath, unpin, updatePins } from './context.js';
import { createCompactionCapture } from './compaction.js';
import { getPiLogger, piSessionId } from './logslines.js';
import { databasePath, runMemory, supportsGlobalStore } from './store.js';

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 100;
const LIST_PREVIEW_LENGTH = 60;
const BROWSER_LIMIT = 20;
const BROWSER_CONTENT_LINES = 10;
const MAX_BROWSER_OFFSET = 1000;
const PAGINATION_GUIDANCE = 'Pagination limit reached; narrow by search, source, or store.';

function hasNextPage(target, result) {
  return target.offset + result.items.length < result.total && target.offset + target.limit <= MAX_BROWSER_OFFSET;
}

function paginationLimited(target, result) {
  return target.offset + result.items.length < result.total && !hasNextPage(target, result);
}

function commandInput(args) {
  return args.trim().split(/\s+/).filter(Boolean);
}

function pinTarget(values) {
  if (values.length === 1) return { store: 'project', id: values[0] };
  if (values.length === 2 && ['project', 'global'].includes(values[0])) return { store: values[0], id: values[1] };
  return null;
}

function removeTarget(values) {
  if (values.length === 1) return { id: values[0] };
  if (values.length === 2 && ['project', 'global'].includes(values[0])) return { store: values[0], id: values[1] };
  return null;
}

function listTarget(values) {
  const remaining = [...values];
  const store = ['project', 'global'].includes(remaining[0]) ? remaining.shift() : 'both';
  const source = ['all', 'pi'].includes(remaining[0]) ? remaining.shift() : 'all';
  if (remaining.length > 2) return null;
  const [limitText, offsetText] = remaining;
  const limit = limitText === undefined ? DEFAULT_LIST_LIMIT : Number(limitText);
  const offset = offsetText === undefined ? 0 : Number(offsetText);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIST_LIMIT || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000) return null;
  return { store, source, limit, offset };
}

function terminalText(text) {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function preview(content) {
  const text = terminalText(content).replace(/\s+/g, ' ').trim();
  return text.length > LIST_PREVIEW_LENGTH ? `${text.slice(0, LIST_PREVIEW_LENGTH)}...` : text;
}

function listMessage(store, source, result, pins) {
  const rows = result.items.map(({ store: memoryStore, memory }) => `- [${memoryStore}] ${memory.id}${pins[memoryStore].has(memory.id) ? ' *' : ''} ${preview(memory.content)}`);
  const label = source === 'all' ? '' : ` · source: ${source}`;
  return [`Nanomneme [${store}]${label}: showing ${result.items.length} of ${result.total}; * pinned`, ...rows].join('\n');
}

function existingStoreMemory({ cwd, home, platform, store, operation, input }) {
  if (store === 'global' && !supportsGlobalStore(platform)) return null;
  if (!existsSync(databasePath({ cwd, home, platform, store }))) return null;
  return runMemory({ cwd, home, platform, store, operation, input, create: false, readOnly: operation !== 'remove' });
}

function listedStore({ cwd, home, platform, store, limit, offset, query, source }) {
  return existingStoreMemory({ cwd, home, platform, store, operation: 'retrieve', input: { query, limit, offset, source: source === 'all' ? undefined : source } }) ?? { total: 0, items: [] };
}

function listResult({ cwd, home, platform, target }) {
  if (target.store !== 'both') {
    const result = listedStore({ cwd, home, platform, ...target });
    return { store: target.store, total: result.total, items: result.items.map((memory) => ({ store: target.store, memory })) };
  }
  const project = listedStore({ cwd, home, platform, store: 'project', limit: 1, offset: 0, query: target.query, source: target.source });
  const global = listedStore({ cwd, home, platform, store: 'global', limit: 1, offset: 0, query: target.query, source: target.source });
  const items = [];
  if (target.offset < project.total) {
    const projectPage = listedStore({ cwd, home, platform, store: 'project', limit: target.limit, offset: target.offset, query: target.query, source: target.source });
    items.push(...projectPage.items.map((memory) => ({ store: 'project', memory })));
    if (items.length < target.limit) {
      const globalPage = listedStore({ cwd, home, platform, store: 'global', limit: target.limit - items.length, offset: 0, query: target.query, source: target.source });
      items.push(...globalPage.items.map((memory) => ({ store: 'global', memory })));
    }
  } else {
    const globalPage = listedStore({ cwd, home, platform, store: 'global', limit: target.limit, offset: target.offset - project.total, query: target.query, source: target.source });
    items.push(...globalPage.items.map((memory) => ({ store: 'global', memory })));
  }
  return { store: 'both', total: project.total + global.total, items };
}

function setBrowserSearch({ ctx, home, platform, target, query }) {
  const next = query.trim() || undefined;
  try {
    listResult({ cwd: ctx.cwd, home, platform, target: { ...target, query: next, offset: 0 } });
  } catch (error) {
    notify(ctx, `Nanomneme search unavailable: ${error.message}`);
    return false;
  }
  target.query = next;
  target.offset = 0;
  return true;
}

function memoryIndexContent(memoryIndex) {
  return [memoryIndex.autoretention, (memoryIndex.total || memoryIndex.brief) ? memoryIndex.content : undefined]
    .filter(Boolean)
    .join('\n\n');
}

function statusLine(label, value) {
  return `${label.padEnd(26)}${value}`;
}

function browserRow({ store, memory }, pinned) {
  return `[${store}]${pinned ? ' *' : ''} ${preview(memory.content)}`;
}

function browserDetails(store, memory, pinned) {
  // Native selectors pad their title by one column on each side.
  const width = Math.max(1, (process.stdout.columns || 80) - 2);
  const lines = wrapTextWithAnsi(terminalText(memory.content).replace(/\t/g, '   '), width);
  const content = lines.length > BROWSER_CONTENT_LINES
    ? [...lines.slice(0, BROWSER_CONTENT_LINES - 1), truncateToWidth('… content truncated', width)].join('\n')
    : lines.join('\n');
  return terminalText([
    `Nanomneme [${store}] ${memory.id}${pinned ? ' · pinned' : ''}`,
    '',
    content,
    '',
    `Kind       ${memory.kind}`,
    `Scope      ${memory.scope}`,
    `Namespace  ${memory.namespace ?? '(none)'}`,
    `Tags       ${memory.tags.length ? memory.tags.join(', ') : '(none)'}`,
    `Importance ${memory.importance}`,
    `Confidence ${memory.confidence}`,
    `Created    ${memory.created_at}`,
    `Updated    ${memory.updated_at}`,
    `Expires    ${memory.expires_at ?? '(never)'}`,
    `Removed    ${memory.removed_at ?? '(active)'}`,
    `Metadata   ${JSON.stringify(memory.metadata)}`,
  ].join('\n'));
}

function browserPins({ cwd, home }) {
  return {
    project: new Set(readPins(pinsPath({ cwd, home, store: 'project' }))),
    global: new Set(readPins(pinsPath({ cwd, home, store: 'global' }))),
  };
}

const BROWSER_TABS = ['status', 'both', 'project', 'global'];

function browserTarget(state) {
  return {
    store: state.tab === 'status' ? 'both' : state.tab,
    source: state.source,
    limit: BROWSER_LIMIT,
    offset: state.offsets[state.tab] ?? 0,
    query: state.query,
  };
}

class MemoryBrowser {
  constructor({ tui, theme, keybindings, state, page, status, done }) {
    this.tui = tui;
    this.theme = theme;
    this.keybindings = keybindings;
    this.state = state;
    this.page = page;
    this.status = status;
    this.done = done;
  }

  items() {
    if (this.state.tab === 'status') return [{ key: 'close', label: 'Close' }];
    const { result, pins } = this.page();
    return [
      { key: 'search', label: 'Search' },
      { key: 'source', label: `Source: ${this.state.source}` },
      ...(this.state.query ? [{ key: 'clear-search', label: 'Clear search' }] : []),
      ...result.items.map((item) => ({
        key: `memory:${item.store}:${item.memory.id}`,
        label: browserRow(item, pins[item.store].has(item.memory.id)),
        item,
      })),
      ...(this.state.offsets[this.state.tab] > 0 ? [{ key: 'previous-page', label: 'Previous page' }] : []),
      ...(hasNextPage(browserTarget(this.state), result) ? [{ key: 'next-page', label: 'Next page' }] : []),
      { key: 'close', label: 'Close' },
    ];
  }

  selected(items) {
    const previous = this.state.focus[this.state.tab] ?? { key: 'search', index: 0 };
    const match = items.findIndex((item) => item.key === previous.key);
    const fallback = Math.max(0, Math.min(previous.index ?? 0, items.length - 1));
    let index;
    if (match >= 0) index = match;
    else if (previous.key.startsWith('memory:')) {
      const lastMemory = items.findLastIndex((item) => item.item);
      index = lastMemory >= 0 ? Math.min(fallback, lastMemory) : fallback;
    } else index = fallback;
    const selected = items[index];
    this.state.focus[this.state.tab] = { key: selected.key, index };
    return selected;
  }

  handleInput(data) {
    const up = this.keybindings.matches(data, 'tui.select.up');
    const down = this.keybindings.matches(data, 'tui.select.down');
    const confirm = this.keybindings.matches(data, 'tui.select.confirm');
    const cancel = this.keybindings.matches(data, 'tui.select.cancel');
    if (matchesKey(data, 'left') || matchesKey(data, 'h')) {
      const index = BROWSER_TABS.indexOf(this.state.tab);
      if (index > 0) this.state.tab = BROWSER_TABS[index - 1];
    } else if (matchesKey(data, 'right') || matchesKey(data, 'l')) {
      const index = BROWSER_TABS.indexOf(this.state.tab);
      if (index < BROWSER_TABS.length - 1) this.state.tab = BROWSER_TABS[index + 1];
    } else if (up || matchesKey(data, 'k') || down || matchesKey(data, 'j')) {
      const items = this.items();
      const current = this.selected(items);
      const delta = up || matchesKey(data, 'k') ? -1 : 1;
      const index = Math.max(0, Math.min(items.indexOf(current) + delta, items.length - 1));
      this.state.focus[this.state.tab] = { key: items[index].key, index };
    } else if (confirm) {
      this.done({ type: 'select', item: this.selected(this.items()) });
      return true;
    } else if (cancel) {
      this.done({ type: 'close' });
      return true;
    } else {
      return false;
    }
    this.tui.requestRender();
    return true;
  }

  render(width) {
    const tabs = BROWSER_TABS.map((tab) => tab === this.state.tab
      ? this.theme.fg('accent', this.theme.bold(`[${tab === 'both' ? 'All' : tab[0].toUpperCase() + tab.slice(1)}]`))
      : tab === 'both' ? 'All' : tab[0].toUpperCase() + tab.slice(1));
    const lines = [tabs.join('  ')];
    if (this.state.tab === 'status') lines.push(...terminalText(this.status()).split('\n'), '', 'Enter or Esc to close');
    else {
      const { result } = this.page();
      lines.push([
        `Nanomneme memories [${this.state.tab}]`,
        `source: ${this.state.source}`,
        `showing ${result.items.length} of ${result.total}`,
        this.state.query ? `search: ${terminalText(this.state.query)}` : undefined,
      ].filter(Boolean).join(' · '), '');
      if (paginationLimited(browserTarget(this.state), result)) lines.push(PAGINATION_GUIDANCE);
      const items = this.items();
      const selected = this.selected(items);
      // Leave room for Pi's surrounding widgets/footer. The marker also lets
      // fullscreen's input dock follow selection when it allocates less space.
      const height = Math.max(1, (this.tui.terminal?.rows ?? 24) - 6);
      const capacity = Math.max(1, height - lines.length - 2);
      const start = Math.max(0, Math.min(items.indexOf(selected) - Math.floor(capacity / 2), items.length - capacity));
      const visible = items.slice(start, start + capacity).map(item => `${item.key === selected.key ? '> ' : '  '}${item.label}`);
      if (height < 6) lines.splice(0, lines.length, `> ${selected.label}`);
      else lines.push(...visible, '', '←→ tabs · ↑↓ navigate · enter select · esc close');
    }
    return lines.map(line => `${line.startsWith('> ') ? CURSOR_MARKER : ''}${truncateToWidth(line, width)}`);
  }

  invalidate() {}
}

async function browseMemoryNative({ ctx, home, platform, refresh, logger }) {
  const target = { store: 'both', source: 'all', limit: BROWSER_LIMIT, offset: 0, query: undefined };
  while (true) {
    const result = listResult({ cwd: ctx.cwd, home, platform, target });
    if (result.items.length === 0 && target.offset > 0) {
      target.offset = Math.max(0, target.offset - target.limit);
      continue;
    }
    const pins = browserPins({ cwd: ctx.cwd, home });
    const rows = result.items.map((item, index) => ({ item, label: `${browserRow(item, pins[item.store].has(item.memory.id))} · #${index + 1}` }));
    const title = [
      `Nanomneme memories [${target.store}]`, `source: ${target.source}`,
      `showing ${result.items.length} of ${result.total}`, target.query ? `search: ${terminalText(target.query)}` : undefined,
      paginationLimited(target, result) ? PAGINATION_GUIDANCE : undefined,
    ].filter(Boolean).join(' · ');
    const choice = await ctx.ui.select(title, [
      'Search', `Store: ${target.store}`, `Source: ${target.source}`,
      ...(target.query ? ['Clear search'] : []), ...rows.map(({ label }) => label),
      ...(target.offset > 0 ? ['Previous page'] : []),
      ...(hasNextPage(target, result) ? ['Next page'] : []), 'Close',
    ]);
    if (!choice || choice === 'Close') return;
    const selected = rows.find(({ label }) => label === choice)?.item;
    if (selected) {
      const pinned = pins[selected.store].has(selected.memory.id);
      const action = await ctx.ui.select(browserDetails(selected.store, selected.memory, pinned), [pinned ? 'Unpin' : 'Pin', 'Remove', 'Back']);
      if (action && action !== 'Back') await applyBrowserAction({ ctx, home, platform, refresh, logger, selected, pinned, action });
    } else if (choice === 'Search') {
      const query = await ctx.ui.input('Search nanomneme memories', target.query ?? '');
      if (query !== undefined) setBrowserSearch({ ctx, home, platform, target, query });
    } else if (choice === 'Clear search') {
      target.query = undefined; target.offset = 0;
    } else if (choice.startsWith('Store:')) {
      const store = await ctx.ui.select('Nanomneme store', ['Both', 'Project', 'Global']);
      if (store) { target.store = store.toLowerCase(); target.offset = 0; }
    } else if (choice.startsWith('Source:')) {
      const source = await ctx.ui.select('Nanomneme source', ['All', 'Pi']);
      if (source) { target.source = source.toLowerCase(); target.offset = 0; }
    } else if (choice === 'Previous page') target.offset = Math.max(0, target.offset - target.limit);
    else if (choice === 'Next page') target.offset += target.limit;
  }
}

async function browseMemory({ ctx, home, platform, refresh, status, logger }) {
  if (ctx.hasUI === false) {
    notify(ctx, 'Nanomneme interactive memory browser is unavailable in this mode. Use /memory list, status, pin, unpin, or remove.');
    return;
  }
  if (ctx.mode !== 'tui') {
    notify(ctx, status(ctx));
    return browseMemoryNative({ ctx, home, platform, refresh, logger });
  }

  const state = {
    tab: 'status',
    source: 'all',
    query: undefined,
    offsets: { both: 0, project: 0, global: 0 },
    focus: {},
  };
  while (true) {
    const choice = await ctx.ui.custom((tui, theme, keybindings, done) => new MemoryBrowser({
      tui,
      theme,
      keybindings,
      state,
      status: () => status(ctx),
      page: () => {
        let target = browserTarget(state);
        let result = listResult({ cwd: ctx.cwd, home, platform, target });
        while (result.items.length === 0 && target.offset > 0) {
          state.offsets[state.tab] = Math.max(0, Math.min(target.offset - target.limit, Math.floor((result.total - 1) / target.limit) * target.limit));
          target = browserTarget(state);
          result = listResult({ cwd: ctx.cwd, home, platform, target });
        }
        return { result, pins: browserPins({ cwd: ctx.cwd, home }) };
      },
      done,
    }));
    if (!choice || choice.type === 'close' || choice.item.key === 'close') return;
    const { item } = choice;
    if (item.key === 'search') {
      const query = await ctx.ui.input('Search nanomneme memories', state.query ?? '');
      if (query !== undefined) {
        const target = browserTarget(state);
        if (setBrowserSearch({ ctx, home, platform, target, query })) {
          state.query = target.query;
          state.offsets[state.tab] = target.offset;
        }
      }
      continue;
    }
    if (item.key === 'clear-search') {
      state.query = undefined;
      state.offsets[state.tab] = 0;
      continue;
    }
    if (item.key === 'source') {
      const source = await ctx.ui.select('Nanomneme source', ['All', 'Pi']);
      if (source) {
        state.source = source.toLowerCase();
        state.offsets[state.tab] = 0;
      }
      continue;
    }
    if (item.key === 'previous-page') {
      state.offsets[state.tab] = Math.max(0, state.offsets[state.tab] - BROWSER_LIMIT);
      state.focus[state.tab] = { key: 'next-page', index: state.focus[state.tab].index };
      continue;
    }
    if (item.key === 'next-page') {
      state.offsets[state.tab] += BROWSER_LIMIT;
      state.focus[state.tab] = { key: 'previous-page', index: state.focus[state.tab].index };
      continue;
    }
    if (!item.item) continue;
    const selected = item.item;
    const pins = browserPins({ cwd: ctx.cwd, home });
    const pinned = pins[selected.store].has(selected.memory.id);
    const action = await ctx.ui.select(browserDetails(selected.store, selected.memory, pinned), [pinned ? 'Unpin' : 'Pin', 'Remove', 'Back']);
    if (action && action !== 'Back') await applyBrowserAction({ ctx, home, platform, refresh, logger, selected, pinned, action });
  }
}

async function applyBrowserAction({ ctx, home, platform, refresh, logger, selected, pinned, action }) {
  const { store, memory } = selected;
  const readActive = () => existingStoreMemory({ cwd: ctx.cwd, home, platform, store, operation: 'recall', input: { id: memory.id } });
  const missing = `Nanomneme memory is no longer active [${store}] ${memory.id}.`;
  if (action === 'Remove') {
    const confirmed = await logger.run({ operation: 'browser_remove', session_id: piSessionId(ctx) }, async observation => {
      // Successful preflight and cancellation have no terminal mutation record.
      const result = readActive() ? await ctx.ui.confirm('Remove nanomneme memory?', `[${store}] ${memory.id}\n${preview(memory.content)}\n\nThis is reversible soft removal.`) : null;
      observation.setStatus('skipped');
      return result;
    });
    if (confirmed === null) { notify(ctx, missing); return; }
    if (!confirmed) return;
  }
  const mutation = logger.run({ operation: `browser_${action.toLowerCase()}`, session_id: piSessionId(ctx) }, observation => {
    if (action !== 'Remove' && !readActive()) { observation.setStatus('not_found'); return { message: missing }; }
    if (action === 'Pin' || action === 'Unpin') {
      const path = pinsPath({ cwd: ctx.cwd, home, store });
      updatePins(path, (pins) => (action === 'Pin' ? pin(pins, memory.id) : unpin(pins, memory.id)));
      return { reason: action.toLowerCase(), message: `Nanomneme ${action.toLowerCase()}ned [${store}] ${memory.id}.` };
    }
    const result = existingStoreMemory({ cwd: ctx.cwd, home, platform, store, operation: 'remove', input: { id: memory.id, mode: 'soft' } });
    if (!result) { observation.setStatus('not_found'); return { message: missing }; }
    return { reason: 'remove', message: pinned
      ? `Nanomneme removed [${store}] ${memory.id}. Its pin remains configured and is now unresolved until unpinned.`
      : `Nanomneme removed [${store}] ${memory.id}.` };
  });
  if (mutation.reason) refresh(mutation.reason);
  notify(ctx, mutation.message);
}

function notify(ctx, message) {
  ctx.ui.notify(terminalText(message), 'info');
}

function projectIsTrusted(ctx) {
  if (typeof ctx?.isProjectTrusted !== 'function') return false;
  try {
    return ctx.isProjectTrusted() === true;
  } catch {
    return false;
  }
}

function projectTrustFailure(ctx) {
  if (typeof ctx?.isProjectTrusted !== 'function') return undefined;
  try {
    ctx.isProjectTrusted();
  } catch (error) {
    return error;
  }
  return undefined;
}

function validateConfiguration({ cwd, home, agentDir, includeProject = true }) {
  const stores = includeProject ? ['project', 'global'] : ['global'];
  for (const store of stores) {
    readSettings(settingsPath({ cwd, home, agentDir, store }));
    readPins(pinsPath({ cwd, home, store }));
  }
}

export function registerPiMemory(pi, options = {}) {
  let pending = true;
  let pendingReason = 'session_start';
  let promptCountSinceInjection = 0;
  let periodicPolicy = { enabled: false, every_n_prompts: 5 };
  let lastInjection;
  let lastError;
  const refresh = (reason) => {
    pending = true;
    pendingReason = reason ?? pendingReason;
  };
  const agentDir = options.agentDir ?? piAgentDir({ home: options.home });
  const logger = options.logger ?? getPiLogger({ home: options.home, agentDir });
  const memoryOptions = { ...options, agentDir };
  const captureCompaction = createCompactionCapture({ ...memoryOptions, logger });
  let lastCapture;
  const index = (cwd, { includeProject = true } = {}) => buildMemoryIndex({
    cwd,
    ...memoryOptions,
    includeProject,
  });
  const status = (ctx) => {
    let projectPins;
    let globalPins;
    let memoryIndex;
    let capture;
    try {
      projectPins = readPins(pinsPath({ cwd: ctx.cwd, home: options.home, store: 'project' }));
      globalPins = readPins(pinsPath({ cwd: ctx.cwd, home: options.home, store: 'global' }));
      memoryIndex = index(ctx.cwd);
      capture = captureAvailability({ cwd: ctx.cwd, ...memoryOptions, includeProject: projectIsTrusted(ctx) });
    } catch (error) {
      lastError = { message: error.message, occurredAt: new Date().toISOString() };
    }
    const policy = memoryIndex?.reinjection ?? periodicPolicy;
    const last = lastInjection
      ? `${lastInjection.reason} at ${lastInjection.injectedAt} · ${lastInjection.indexCount} ${lastInjection.indexCount === 1 ? 'entry' : 'entries'} · ${lastInjection.characterCount} characters`
      : 'none';
    return [
      'Nanomneme status',
      statusLine('Injection pending', pending ? 'yes' : 'no'),
      statusLine('Periodic reinjection', policy.enabled ? `every ${policy.every_n_prompts} prompts` : 'disabled'),
      statusLine('Prompts since injection', promptCountSinceInjection),
      statusLine('Last', last),
      statusLine('Autoretention', memoryIndex ? (memoryIndex.autoretention ? 'enabled' : 'disabled') : 'unavailable'),
      statusLine('Summary autocapture', capture ? (capture.enabled ? `enabled: ${capture.reason}` : 'disabled') : 'unavailable'),
      statusLine('Last summary capture', lastCapture?.state ?? 'none'),
      statusLine('Pins', `project: ${projectPins?.length ?? 'unavailable'} · global: ${globalPins?.length ?? 'unavailable'}`),
      statusLine('Index', `budget: ${memoryIndex?.budget ?? 'unavailable'} · current: ${memoryIndex ? memoryIndexContent(memoryIndex).length : 'unavailable'} · unresolved: ${memoryIndex?.unresolved ?? 'unavailable'}`),
      statusLine('Error', lastError ? `${lastError.message} at ${lastError.occurredAt}` : 'none'),
    ].join('\n');
  };
  const showStatus = (ctx) => notify(ctx, status(ctx));

  pi.on('session_start', (_event, ctx) => {
    refresh('session_start');
    if (!ctx) return;
    const trustFailure = projectTrustFailure(ctx);
    if (trustFailure) notify(ctx, `Nanomneme project trust check unavailable (${trustFailure.message}); using global-only memory context for this session.`);
    try {
      validateConfiguration({
        cwd: ctx.cwd,
        ...memoryOptions,
        includeProject: projectIsTrusted(ctx),
      });
      const capture = captureAvailability({ cwd: ctx.cwd, ...memoryOptions, includeProject: projectIsTrusted(ctx) });
      if (capture.enabled) notify(ctx, `Nanomneme native summary capture: ${capture.reason}.`);
    } catch (error) {
      notify(ctx, `Nanomneme configuration unavailable: ${error.message}`);
    }
  });
  pi.on('session_compact', async (event, ctx) => {
    refresh('compact');
    lastCapture = await captureCompaction(event, ctx);
    refresh('compact');
    if (lastCapture.state === 'saved') {
      try { notify(ctx, `Nanomneme saved project checkpoint ${lastCapture.id}.`); } catch {}
    }
  });
  pi.on('before_agent_start', (event, ctx) => {
    if (event.messageType === 'custom') return undefined;
    if (!pending && periodicPolicy.enabled) {
      promptCountSinceInjection += 1;
      if (promptCountSinceInjection >= periodicPolicy.every_n_prompts) refresh('cadence');
    }
    if (!pending) return undefined;
    try {
      const memoryIndex = index(ctx.cwd, { includeProject: projectIsTrusted(ctx) });
      periodicPolicy = memoryIndex.reinjection;
      const content = memoryIndexContent(memoryIndex);
      pending = false;
      promptCountSinceInjection = 0;
      lastError = undefined;
      if (!content) return undefined;
      lastInjection = {
        reason: pendingReason,
        injectedAt: new Date().toISOString(),
        characterCount: content.length,
        indexCount: memoryIndex.total,
        unresolvedPins: memoryIndex.unresolved,
      };
      return { systemPrompt: `${event.systemPrompt}\n\n${content}` };
    } catch (error) {
      lastError = { message: error.message, occurredAt: new Date().toISOString() };
      notify(ctx, `Nanomneme memory index unavailable: ${error.message}`);
      return undefined;
    }
  });
  pi.registerCommand('memory', {
    description: 'Browse, refresh, list, remove, pin, unpin, or inspect Pi nanomneme memory context.',
    handler: async (args, ctx) => {
      const [action, ...values] = commandInput(args);
      if ((action === undefined || action === 'browse') && values.length === 0) {
        await browseMemory({ ctx, home: options.home, platform: options.platform, refresh, status, logger });
        return;
      }
      if (action === 'refresh' && values.length === 0) {
        refresh('refresh');
        notify(ctx, 'Nanomneme memory index will refresh on the next prompt.');
        return;
      }
      if (action === 'status' && values.length === 0) {
        showStatus(ctx);
        return;
      }
      if (action === 'list') {
        const target = listTarget(values);
        if (target) {
          const result = listResult({ cwd: ctx.cwd, home: options.home, platform: options.platform, target });
          const pins = {
            project: new Set(readPins(pinsPath({ cwd: ctx.cwd, home: options.home, store: 'project' }))),
            global: new Set(readPins(pinsPath({ cwd: ctx.cwd, home: options.home, store: 'global' }))),
          };
          notify(ctx, listMessage(result.store, target.source, result, pins));
          return;
        }
      }
      if (action === 'remove') {
        const target = removeTarget(values);
        if (target) {
          const mutation = logger.run({ operation: 'command_remove', session_id: piSessionId(ctx) }, observation => {
            const matches = target.store ? [target.store] : ['project', 'global'].filter(store => existingStoreMemory({
              cwd: ctx.cwd, home: options.home, platform: options.platform, store, operation: 'recall', input: { id: target.id },
            }));
            if (matches.length !== 1) {
              observation.setStatus(matches.length ? 'blocked' : 'not_found');
              return { message: matches.length ? `Nanomneme memory ID is ambiguous; use /memory remove project ${target.id} or /memory remove global ${target.id}.` : `Nanomneme memory not found in project or global stores: ${target.id}.` };
            }
            const store = matches[0];
            const result = existingStoreMemory({ cwd: ctx.cwd, home: options.home, platform: options.platform, store, operation: 'remove', input: { id: target.id, mode: 'soft' } });
            if (!result) observation.setStatus('not_found');
            return result ? { reason: 'remove', message: `Nanomneme removed [${store}] ${target.id}. Any matching pin remains configured until /memory unpin.` } : { message: `Nanomneme memory not found [${store}] ${target.id}.` };
          });
          if (mutation.reason) refresh(mutation.reason);
          notify(ctx, mutation.message);
          return;
        }
      }
      if (['pin', 'unpin'].includes(action)) {
        const target = pinTarget(values);
        if (target) {
          const mutation = logger.run({ operation: `command_${action}`, session_id: piSessionId(ctx) }, observation => {
            if (action === 'pin' && !existingStoreMemory({ cwd: ctx.cwd, home: options.home, platform: options.platform, store: target.store, operation: 'recall', input: { id: target.id } })) {
              const globalMemory = target.store === 'project' && values.length === 1 && existingStoreMemory({ cwd: ctx.cwd, home: options.home, platform: options.platform, store: 'global', operation: 'recall', input: { id: target.id } });
              observation.setStatus('not_found');
              return { message: globalMemory ? `Nanomneme memory is global; use /memory pin global ${target.id}.` : `Nanomneme memory not found [${target.store}] ${target.id}.` };
            }
            const path = pinsPath({ cwd: ctx.cwd, home: options.home, store: target.store });
            let pins;
            updatePins(path, (current) => {
              pins = current;
              return action === 'pin' ? pin(current, target.id) : unpin(current, target.id);
            });
            observation.setStatus(action === 'unpin' && !pins.includes(target.id) ? 'not_found' : 'ok');
            return { reason: action, message: `Nanomneme ${action}ned [${target.store}] ${target.id}.` };
          });
          if (mutation.reason) refresh(mutation.reason);
          notify(ctx, mutation.message);
          return;
        }
      }
      notify(ctx, 'Usage: /memory [browse] | refresh | status | list [project|global] [all|pi] [limit] [offset] | remove [project|global] <id> | pin [project|global] <id> | unpin [project|global] <id>');
    },
  });
  return { refresh, logger };
}
