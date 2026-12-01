import { createMemoryLogger } from '@openlines/nmnm-core/logging';
import manifest from '../package.json' with { type: 'json' };
import { userConfigPath } from './config.js';

export function getMemoryLogger({ home, configPath }) {
  return createMemoryLogger({
    home,
    adapterConfigPath: userConfigPath(home, configPath),
    service: { namespace: 'openlines', name: 'nanomneme', component: 'nmnm-mcp', version: manifest.version },
  });
}
