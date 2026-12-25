#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLoggingPackages } from './check-logging-packages.js';
import { requireNativeHost, runRequiredNativeTests } from './required-native-tests.js';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const run = (files, expected, extra = {}) => runRequiredNativeTests(files, { cwd, expected, env: { ...process.env, ...extra } });
const [lane, ...extra] = process.argv.slice(2);
if (extra.length || !['adapters', 'hermes'].includes(lane)) throw new Error('Usage: node scripts/check-native-delivery.js <adapters|hermes>');

if (lane === 'hermes') {
  requireNativeHost('NMNM_MCP_HERMES');
  run(['adapters/mcp/test/hermes.test.js'], ['Hermes discovers the extracted standalone MCP archive from config.yaml']);
} else {
  const home = mkdtempSync(join(tmpdir(), 'nmnm-native-host-versions-'));
  try {
    const env = { PATH: process.env.PATH, HOME: home, CODEX_HOME: home, PI_CODING_AGENT_DIR: home, TERM: 'dumb' };
    for (const key of ['NMNM_CLAUDE_FLOOR', 'NMNM_CLAUDE_NATIVE', 'NMNM_CODEX_NATIVE', 'NMNM_PI_NATIVE', 'NMNM_OPENCODE_V2']) {
      console.log(key, execFileSync(requireNativeHost(key), ['--version'], { env, encoding: 'utf8', timeout: 15000 }).trim());
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
  requireNativeHost('NMNM_MCP_TERMINAL_PYTHON');
  run(['adapters/claude/test/native-brief.test.js', 'adapters/claude/test/native-compaction.test.js'], [
    'native Claude delivers an opted-in project brief to a local synthetic provider',
    'native Claude production hooks capture checkpoints without extra inference',
  ], { NMNM_CLAUDE_NATIVE: process.env.NMNM_CLAUDE_FLOOR });
  console.log('Native artifact checks:', checkLoggingPackages().join(', '));
  run(['adapters/mcp/test/native.test.js', 'adapters/mcp/test/pi.test.js', 'adapters/mcp/test/opencode.test.js'], [
    'installed native Claude and Codex execute cross-harness memory journeys',
    'Pi built-in MCP runs the four memory tools from a standalone archive',
    'OpenCode V2 routes a generic MCP registration to each project store',
  ], { NMNM_MCP_PI: process.env.NMNM_PI_NATIVE, NMNM_MCP_OPENCODE_V2: process.env.NMNM_OPENCODE_V2, NMNM_MCP_TERMINAL_HOST: '' });
}
