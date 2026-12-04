// Bun-safe lifecycle routing. SQLite, validation and policy stay in the Node bridge.
import { realpathSync } from 'node:fs';
import { runBridge } from './bridge-client.js';

const sameDirectory = (a, b) => {
  try { return realpathSync(a) === realpathSync(b); } catch { return false; }
};
const bounded = text => typeof text === 'string' && Buffer.byteLength(text) <= 1048576;

export async function registerCaptureV2(api, contextForSession) {
  const pending = new Map(), controller = new AbortController();
  const availability = { supported: true, reason: 'Requires completed plain-text checkpoints' };
  let hook, task;
  try {
    if (typeof api.event?.subscribe !== 'function') return { supported: false, reason: 'Live compaction events unavailable', dispose() {} };
    hook = await api.session.hook('compaction', async event => {
      pending.delete(event.sessionID);
      if (!availability.supported) return;
      try {
        const ctx = await contextForSession(api, event.sessionID);
        const prepared = runBridge({ op: 'capture_prepare', ctx });
        if (!prepared.ok || prepared.status !== 'prepared') return;
        pending.set(event.sessionID, { ctx, capture: prepared.capture });
        event.system.push({ type: 'text', text: prepared.instructions });
      } catch { /* Capture must never block a model request. */ }
    });
    // Consume only live completion events, never session history or provider streams.
    const events = api.event.subscribe({ types: ['session.compaction.ended', 'session.compaction.failed'], signal: controller.signal });
    task = (async () => {
      try {
        for await (const event of events) {
          if (!['session.compaction.ended', 'session.compaction.failed'].includes(event.type)) continue;
          const state = pending.get(event.data?.sessionID);
          if (!state) continue;
          pending.delete(event.data.sessionID);
          if (event.type !== 'session.compaction.ended' || !bounded(event.data.text) || !sameDirectory(event.location?.directory, state.ctx.cwd)) continue;
          try {
            const current = await contextForSession(api, event.data.sessionID);
            if (!sameDirectory(current.cwd, state.ctx.cwd)) continue;
            runBridge({ op: 'capture_complete', ctx: state.ctx, capture: state.capture, text: event.data.text });
          } catch { /* An unavailable or moved session cannot redirect a capture. */ }
        }
      } catch { /* A disconnected event stream disables capture. */ }
      finally { pending.clear(); availability.supported = false; availability.reason = 'Live compaction event stream ended'; }
    })();
    return Object.assign(availability, { async dispose() { controller.abort(); pending.clear(); await hook.dispose(); await task; } });
  } catch {
    controller.abort(); pending.clear(); if (hook) await hook.dispose();
    return { supported: false, reason: 'Compaction hook unavailable', dispose() {} };
  }
}
