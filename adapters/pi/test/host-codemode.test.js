import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { Type } from 'typebox';
import { Check } from 'typebox/value';
import { createAgentSession, createCodemodeExtension, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';

import { loadPiAdapter } from './host-helper.js';
import { MAX_TOOL_RESULT_BYTES, toolOutputSchemas } from '../src/response.js';

async function fixture(t, { trusted = true, denyWrites = false } = {}) {
  const host = await loadPiAdapter(t);
  const settings = SettingsManager.inMemory({ cacheWarming: 'off', compaction: { enabled: false }, retry: { enabled: false } });
  settings.setProjectTrusted(trusted);
  const calls = [];
  const results = [];
  const loader = new DefaultResourceLoader({
    cwd: host.cwd, agentDir: host.agentDir, settingsManager: settings,
    noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    additionalExtensionPaths: [resolve('adapters/pi/extensions/index.js')],
    systemPrompt: 'Synthetic codemode base prompt',
    extensionFactories: [createCodemodeExtension({ mode: 'on', models: false }), pi => {
      pi.on('tool_call', event => {
        calls.push(event);
        const annotations = pi.getAllTools().find(tool => tool.name === event.toolName)?.annotations;
        if (denyWrites && annotations?.destructiveHint) return { block: true, reason: 'Synthetic permission denial' };
      });
      pi.on('tool_result', event => { results.push(event); });
    }],
  });
  await loader.reload();
  assert.deepEqual(loader.getExtensions().errors, []);
  const model = {
    id: 'synthetic-codemode-model', name: 'Synthetic codemode model', api: 'anthropic-messages', provider: 'anthropic',
    baseUrl: 'https://synthetic.invalid', input: ['text'], reasoning: false, contextWindow: 100000, maxTokens: 100,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  const runtime = await ModelRuntime.create({ authPath: join(host.agentDir, 'auth.json'), modelsPath: null, refreshOnCreate: false });
  t.mock.method(runtime, 'hasConfiguredAuth', () => true);
  let script;
  let serial = 0;
  const contexts = [];
  // Fake inference only. Pi owns QuickJS, nested validation, hooks, trust context and refresh.
  t.mock.method(runtime, 'streamSimple', (_model, context) => {
    contexts.push(structuredClone(context));
    const content = script === undefined ? [{ type: 'text', text: 'ok' }]
      : [{ type: 'toolCall', id: `codemode-${++serial}`, name: 'codemode', arguments: { code: script } }];
    script = undefined;
    const message = {
      role: 'assistant', content, api: model.api, provider: model.provider, model: model.id,
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: content[0].type === 'toolCall' ? 'toolUse' : 'stop', timestamp: Date.now(),
    };
    const stream = createAssistantMessageEventStream();
    stream.push({ type: 'done', reason: message.stopReason, message });
    stream.end();
    return stream;
  });
  const { session } = await createAgentSession({
    cwd: host.cwd, agentDir: host.agentDir, model, modelRuntime: runtime, resourceLoader: loader,
    settingsManager: settings, sessionManager: SessionManager.inMemory(host.cwd), noTools: 'builtin', thinkingLevel: 'off',
  });
  t.after(() => session.dispose());
  const errors = [];
  await session.bindExtensions({ onError: error => errors.push(error) });
  session.setActiveToolsByName(['retain_memory', 'recall_memory', 'retrieve_memory', 'remove_memory', 'codemode']);
  return {
    ...host, session, contexts, calls, results,
    async run(code) {
      script = code;
      await session.prompt('Synthetic user prompt');
      assert.deepEqual(errors, []);
      const result = session.messages.findLast(message => message.role === 'toolResult' && message.toolName === 'codemode');
      assert.ok(result);
      assert.equal(result.isError, false, JSON.stringify(result));
      const output = result.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
      return JSON.parse(output.trim().split('\n').at(-1));
    },
  };
}

test('Pi codemode receives structured CRUD and null results through the real nested pipeline', async t => {
  const host = await fixture(t);
  const value = await host.run(`
    const retained = await tools.retain_memory({content: 'Synthetic structured memory'});
    const recalled = await tools.recall_memory({id: retained.id});
    const page = await tools.retrieve_memory({});
    const search = await tools.retrieve_memory({query: 'structured'});
    const removed = await tools.remove_memory({id: retained.id});
    const missing = await tools.recall_memory({id: retained.id});
    text(JSON.stringify({type: typeof retained, id: retained.id, content: recalled.content, total: page.total, score: search.items[0].score, mode: removed.mode, missing}));
  `);
  assert.equal(value.type, 'object');
  assert.equal(value.content, 'Synthetic structured memory');
  assert.equal(value.total, 1);
  assert.ok(value.score < 0);
  for (const result of host.results.filter(event => event.toolName === 'retrieve_memory')) {
    assert.equal(Check(toolOutputSchemas(Type).retrieve, result.structuredContent), true);
  }
  assert.equal(value.mode, 'soft');
  assert.equal(value.missing, null);
  const nested = host.calls.filter(event => event.parentToolCallId);
  assert.deepEqual(nested.map(event => event.toolName), ['retain_memory', 'recall_memory', 'retrieve_memory', 'retrieve_memory', 'remove_memory', 'recall_memory']);
  assert.ok(nested.every(event => event.parentToolCallId.startsWith('codemode-')));
});

test('Pi codemode validation rejects before store creation and core errors do not retain memories', async t => {
  const host = await fixture(t);
  assert.equal(await host.run(`
    let rejected = false;
    try { await tools.retain_memory({content:'Invalid score',importance:2}); } catch (error) { rejected = error.message.length > 0; }
    text(JSON.stringify(rejected));
  `), true);
  assert.equal(existsSync(join(host.cwd, '.nanomneme/memory.db')), false);
  assert.deepEqual(await host.run(`
    let rejected = false;
    try { await tools.retain_memory({content:'   '}); } catch (error) { rejected = error.message.length > 0; }
    const page = await tools.retrieve_memory({});
    text(JSON.stringify({rejected,total:page.total}));
  `), { rejected: true, total: 0 });
});

test('Pi codemode honors annotation-based permission denial without blocking reads', async t => {
  const denied = await fixture(t, { denyWrites: true });
  assert.deepEqual(await denied.run(`
    const page = await tools.retrieve_memory({});
    let blocked = false;
    try { await tools.retain_memory({content:'Denied'}); } catch (error) { blocked = error.message.includes('Synthetic permission denial'); }
    text(JSON.stringify({total:page.total,blocked}));
  `), { total: 0, blocked: true });
  assert.equal(existsSync(join(denied.cwd, '.nanomneme/memory.db')), false);
});

test('Pi codemode enforces project trust while allowing explicit global operations', async t => {
  const host = await fixture(t, { trusted: false });
  const value = await host.run(`
    let blocked = false;
    try { await tools.retain_memory({content:'Untrusted project'}); } catch (error) { blocked = error.message.includes('trusted project'); }
    const global = await tools.retain_memory({content:'Explicit global',scope:'global'});
    const recalled = await tools.recall_memory({id:global.id,store:'global'});
    text(JSON.stringify({blocked,scope:recalled.scope}));
  `);
  assert.deepEqual(value, { blocked: true, scope: 'global' });
  assert.equal(existsSync(join(host.cwd, '.nanomneme/memory.db')), false);
});

test('Pi codemode structured truncation keeps full records out of nested results', async t => {
  const host = await fixture(t);
  assert.deepEqual(await host.run(`
    const retained = await tools.retain_memory({content:'界'.repeat(20000)});
    const recalled = await tools.recall_memory({id:retained.memory.id});
    const page = await tools.retrieve_memory({});
    text(JSON.stringify({retained:retained.truncated,recalled:recalled.truncated,page:page.truncated,total:page.total}));
  `), { retained: true, recalled: true, page: true, total: 1 });
  const nested = host.results.filter(event => event.parentToolCallId);
  assert.equal(nested.length, 3);
  for (const result of nested) {
    assert.equal(result.structuredContent.truncated, true);
    assert.ok(Buffer.byteLength(JSON.stringify(result.structuredContent)) <= MAX_TOOL_RESULT_BYTES);
    assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
  }
});

test('Pi codemode mutations queue transient context refresh and removal on the next user prompt', async t => {
  const host = await fixture(t);
  const record = await host.run(`const memory = await tools.retain_memory({content:'Synthetic refresh target'}); text(JSON.stringify({id:memory.id}));`);
  await host.session.prompt('Observe refreshed context');
  assert.match(JSON.stringify(host.contexts.at(-1).messages.filter(message => message.role === 'system')), /Synthetic refresh target/);
  await host.run(`await tools.remove_memory({id:${JSON.stringify(record.id)}}); text(JSON.stringify({removed:true}));`);
  await host.session.prompt('Observe removed context');
  assert.doesNotMatch(JSON.stringify(host.contexts.at(-1).messages.filter(message => message.role === 'system')), /Synthetic refresh target/);
  assert.doesNotMatch(JSON.stringify(host.session.messages.filter(message => message.role === 'system')), /Synthetic refresh target/);
});
