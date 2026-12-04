import { setupTuiV2 } from './src/tui-v2.js';

export default {
  id: 'nmnm-opencode-tui',
  setup(api) {
    if (!api.client || !api.keymap?.layer) throw new Error('Nanomneme requires OpenCode 2.0.0 or later.');
    return setupTuiV2(api);
  },
};
