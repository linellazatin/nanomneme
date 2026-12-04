import { setupServerV2 } from './src/server-v2.js';

export default {
  id: 'nmnm-opencode',
  setup(api) {
    if (!api.session || !api.tool || !api.rpc) throw new Error('Nanomneme requires OpenCode 2.0.0 or later.');
    return setupServerV2(api);
  },
};
