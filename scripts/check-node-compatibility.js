#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
// Reviewed Node lanes: the exact >=22.19.0 engine floor, then every major through the latest stable Node.
export const NODE_LANES = ['22.19.0', '23', '24', '25', '26'];

export function satisfiesNodeLane(selector, running) {
  return selector.includes('.') ? running === selector : running.startsWith(`${selector}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [selector, ...extra] = process.argv.slice(2);
  if (!NODE_LANES.includes(selector) || extra.length) {
    throw new Error(`Usage: node scripts/check-node-compatibility.js <${NODE_LANES.join('|')}>`);
  }
  const running = process.versions.node;
  if (!satisfiesNodeLane(selector, running)) {
    throw new Error(`Expected Node ${selector}, received ${running}`);
  }
  // The full repository suite, including the generated-runtime check, must pass under the selected Node,
  // not only under the development host.
  execFileSync('npm', ['test'], { cwd: root, stdio: 'inherit' });
  console.log(`Node ${running} compatibility: repository tests passed`);
}
