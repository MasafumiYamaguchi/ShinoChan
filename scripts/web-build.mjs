// The app built for Lynx's web platform, for what shows it in a browser: the pictures
// without a phone (web-shots.mjs) and the desktop host (build-desktop.mjs).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { pluginReactLynx } from '@lynx-js/react-rsbuild-plugin';
import { createRsbuild } from '@rsbuild/core';

import { artDefine } from './art.mjs';
import { versionDefine } from './version.mjs';

const ROOT = join(import.meta.dirname, '..');
// The web platform's own files.
export const CORE = join(
  ROOT,
  'node_modules/@lynx-js/web-core/dist/client_prod',
);

/** Builds main.web.bundle into dist. probeUrl: '' for an app that reports nothing. */
export async function buildWeb({ dist, probeUrl = '' }) {
  const rsbuild = await createRsbuild({
    cwd: ROOT,
    config: {
      source: {
        entry: { main: './src/index.tsx' },
        define: {
          ...artDefine(),
          ...versionDefine(),
          __PROBE_URL__: JSON.stringify(probeUrl),
        },
      },
      output: { distPath: { root: dist } },
      environments: { web: {} },
      plugins: [
        // As in rsbuild.config.ts.
        pluginReactLynx({
          defaultDisplayLinear: false,
          enableCSSInheritance: true,
          enableNewGesture: true,
        }),
      ],
    },
  });
  await rsbuild.build();

  // The web platform's own lynx.fetch does not work (0.28): use the browser's. The bundle
  // is binary with lengths in it, so the new words take exactly as many bytes.
  const bundle = join(dist, 'main.web.bundle');
  const swap = (from, to) => {
    if (from.length !== to.length) throw new Error('lengths differ');
    const text = readFileSync(bundle, 'latin1');
    writeFileSync(bundle, text.replaceAll(from, to), 'latin1');
  };
  swap('lynx.fetch(', ' (0,fetch)(');
  return bundle;
}
