import { join } from 'node:path';

import { pluginReactLynx } from '@lynx-js/react-rsbuild-plugin';
import { defineConfig } from '@rsbuild/core';

// The network trial's page, built apart from the app:
//   npx rsbuild build --config spikes/door/rsbuild.config.ts
export default defineConfig({
  root: join(import.meta.dirname, '../..'),
  source: { entry: { door: './spikes/door/index.tsx' } },
  output: { distPath: { root: 'dist-door' } },
  plugins: [
    pluginReactLynx({
      defaultDisplayLinear: false,
      enableCSSInheritance: true,
    }),
  ],
});
