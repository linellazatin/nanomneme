import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';
import { checkUserConfig } from '../src/config.js';
import { runStdio } from '../src/runtime.js';

function bindProject(directory, label) {
  try {
    if (typeof directory === 'string' && isAbsolute(directory) && statSync(directory).isDirectory()) {
      return realpathSync(directory);
    }
  } catch {
    // Report an invalid binding without exposing its path.
  }
  throw new TypeError(label + ' must name an absolute existing project directory');
}

function readEnvironment(name, flag) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new TypeError(flag + ' must name an environment variable');
  }
  return Object.hasOwn(process.env, name) ? process.env[name] : undefined;
}

runStdio(() => {
  const { values } = parseArgs({ options: {
    source: { type: 'string' },
    config: { type: 'string' },
    'project-dir': { type: 'string' },
    'project-env': { type: 'string' },
    'session-env': { type: 'string', multiple: true, default: [] },
  } });
  const { source, config: configPath, 'project-dir': fixed, 'project-env': projectEnv, 'session-env': sessionEnv } = values;
  if (!source || source.length > 128 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(source)) {
    throw new TypeError('--source requires a lowercase slug of up to 128 characters');
  }
  if (fixed !== undefined && projectEnv !== undefined) {
    throw new TypeError('Choose one of --project-dir and --project-env');
  }
  const directory = projectEnv !== undefined ? readEnvironment(projectEnv, '--project-env') : fixed ?? process.cwd();
  const label = projectEnv ?? (fixed === undefined ? 'Working directory' : '--project-dir');
  const sessionId = sessionEnv.map(name => readEnvironment(name, '--session-env')).find(value => value?.trim());
  if (configPath !== undefined) checkUserConfig(configPath);
  return {
    cwd: bindProject(directory, label),
    home: homedir(),
    platform: process.platform,
    source,
    configPath,
    session_id: sessionId ?? null,
  };
});
