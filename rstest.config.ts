import { withLynxConfig } from '@lynx-js/react/testing-library/rstest-config';
import { defineConfig } from '@rstest/core';

export default defineConfig({
  extends: withLynxConfig(),
  // A file's text (`?raw`), for the tests of what is not a module: the mini-apps' shell.
  tools: {
    rspack: {
      module: { rules: [{ resourceQuery: /raw/, type: 'asset/source' }] },
    },
  },
});
