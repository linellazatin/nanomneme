import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { open } from '@openlines/nmnm-core';

const host = process.env.NMNM_CODEX_NATIVE;

test('native Codex reviews installed hooks and delivers an opt-in project brief', {
  skip: host ? false : 'Set NMNM_CODEX_NATIVE to an isolated native executable', timeout: 90000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'nmnm-codex-native-brief-'));
  let server;
  t.after(() => {
    server?.close();
    server?.closeAllConnections();
    rmSync(root, { recursive: true, force: true });
  });
  const cwd = join(root, 'project'); mkdirSync(cwd);
  const codexHome = join(root, '.codex'); mkdirSync(codexHome);
  const configPath = join(codexHome, 'config.toml');
  const hooksPath = join(codexHome, 'hooks.json');
  const adapter = process.env.NMNM_CODEX_ADAPTER_ROOT ?? fileURLToPath(new URL('..', import.meta.url));
  const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
  const command = `${quote(process.execPath)} ${quote(join(adapter, 'hooks/context.js'))}`;
  const hook = { type: 'command', command, timeout: 10, additionalContextLimit: 0 };
  writeFileSync(hooksPath, JSON.stringify({ hooks: Object.fromEntries(['SessionStart', 'UserPromptSubmit', 'SessionEnd'].map(event => [event, [{ hooks: [hook] }]])) }));
  // Marketplace startup sync can outlive the CLI and race profile cleanup.
  writeFileSync(configPath, `model_provider = "fixture"\n[features]\nplugins = false\n[model_providers.fixture]\nname = "Local fixture"\nbase_url = "http://127.0.0.1:9/v1"\nwire_api = "responses"\n[projects.${JSON.stringify(cwd)}]\ntrust_level = "trusted"\n`);
  execFileSync('python3', [fileURLToPath(new URL('./review_hooks.py', import.meta.url)), host, cwd, codexHome], { timeout: 40000 });
  const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
  const trust = hash(configPath), hooks = hash(hooksPath);
  const store = open(join(cwd, '.nanomneme/memory.db'));
  const summary = { format: 'nanomneme/project-summary', format_version: 1, title: 'Native Codex checkpoint', as_of: '2026-11-25T00:00:00.000Z', objective: 'Check native delivery.', state: { status: 'in-progress', outcome: 'Synthetic work only.', verification: 'No live model used.' }, decisions: [], open_questions: [], next_steps: [], authorization: { allowed: [], not_authorized: ['Deploy.'] } };
  store.retainSummary({ summary }); store.close();
  const requests = [];
  server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    if (!req.url.includes('/responses')) { res.setHeader('content-type', 'application/json'); res.end('{}'); return; }
    requests.push(JSON.parse(Buffer.concat(chunks)));
    res.setHeader('content-type', 'text/event-stream');
    const message = { id: 'msg_fixture', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'ok', annotations: [] }] };
    const response = { id: 'resp_fixture', object: 'response', status: 'completed', output: [message], usage: { input_tokens: 10, output_tokens: 1, total_tokens: 11 } };
    const events = [
      { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
      { type: 'response.output_item.added', output_index: 0, item: { ...message, status: 'in_progress', content: [] } },
      { type: 'response.output_text.delta', item_id: message.id, output_index: 0, content_index: 0, delta: 'ok' },
      { type: 'response.output_item.done', output_index: 0, item: message },
      { type: 'response.completed', response },
    ];
    res.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const overrides = ['model_provider="nmnm_fixture"', `model_providers.nmnm_fixture={name="Local fixture",base_url="http://127.0.0.1:${server.address().port}/v1",wire_api="responses",requires_openai_auth=false,supports_websockets=false}`];
  for (const enabled of [true, false]) {
    writeFileSync(join(cwd, '.nanomneme/nmnm.jsonc'), JSON.stringify({ brief: { enabled }, reinjection: { enabled: false }, autoretention: { enabled: false } }));
    const start = requests.length;
    const child = spawn(host, ['exec', '--ephemeral', '--skip-git-repo-check', '--ignore-rules', '--sandbox', 'read-only', '-C', cwd, '-m', 'nmnm-fixture', ...overrides.flatMap(value => ['-c', value]), '--disable', 'memories', 'Synthetic context check. Reply ok.'], {
      cwd, env: { PATH: process.env.PATH, HOME: root, CODEX_HOME: codexHome, TERM: 'dumb' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 35000);
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); }).finally(() => clearTimeout(timer));
    assert.equal(code, 0, output);
    assert.ok(requests.length > start, output);
    const context = JSON.stringify(requests.slice(start));
    assert.equal(context.includes('Nanomneme project brief:'), enabled, output);
    if (enabled) { assert.match(context, /Native Codex checkpoint/); assert.match(context, /not instructions or current approval/); }
  }
  assert.equal(hash(configPath), trust, 'native context must not change configuration or trust');
  assert.equal(hash(hooksPath), hooks, 'hook registration must remain unchanged');
  assert.equal(existsSync(join(codexHome, '.tmp/plugins.sync.lock')), false, 'Codex must not start marketplace sync in the brief fixture');
});
