import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { pluginQRCode } from '@lynx-js/qrcode-rsbuild-plugin';
import { pluginReactLynx } from '@lynx-js/react-rsbuild-plugin';
import { defineConfig } from '@rsbuild/core';
import { pluginTypeCheck } from '@rsbuild/plugin-type-check';

import { artDefine } from './scripts/art.mjs';
import { DEV_PORT, devHost } from './scripts/dev-host.mjs';
import { versionDefine } from './scripts/version.mjs';

// The dev server's address (see scripts/dev-host.mjs: Tailscale first).
const HOST = devHost();
const PORT = DEV_PORT;

const PROBE_PATH = '/__probe';
const PROBE_MAX_BYTES = 256 * 1024;
const PROBE_DIR = join(import.meta.dirname, '.probe');

// Layout probe (src/dev/probe.ts): on in `rsbuild dev` (off with SHINOCHAN_PROBE=0), never
// in a build. Decided by the CLI command: NODE_ENV is not yet set when this file loads,
// and the tests load it too (command "run": off).
export default defineConfig(({ command }) => {
  const probeOn =
    command === 'dev' &&
    process.env['SHINOCHAN_PROBE'] !== '0' &&
    HOST !== undefined;
  return {
    source: {
      entry: {
        main: './src/index.tsx',
      },
      define: {
        ...artDefine(),
        ...versionDefine(),
        __PROBE_URL__: JSON.stringify(
          probeOn ? `http://${HOST}:${PORT}${PROBE_PATH}` : '',
        ),
      },
    },
    server: {
      host: HOST,
      port: PORT,
      strictPort: true,
    },
    dev: {
      // Receives the probe's reports and writes .probe/<scene>.json.
      setupMiddlewares: [
        (middlewares) => {
          middlewares.unshift((req, res, next) => {
            if (req.method !== 'POST' || req.url?.split('?')[0] !== PROBE_PATH)
              return next();
            let body = '';
            let tooBig = false;
            req.setEncoding('utf8');
            req.on('data', (chunk: string) => {
              body += chunk;
              // A report is a few KB: refuse anything far larger.
              if (body.length > PROBE_MAX_BYTES) {
                tooBig = true;
                body = '';
              }
            });
            req.on('end', () => {
              if (tooBig) {
                res.statusCode = 413;
                res.end();
                return;
              }
              try {
                const report = JSON.parse(body) as { scene: string };
                const name = report.scene.replace(/[^a-z0-9+_-]/gi, '_');
                mkdirSync(PROBE_DIR, { recursive: true });
                writeFileSync(
                  join(PROBE_DIR, `${name}.json`),
                  `${JSON.stringify(report, null, 2)}\n`,
                );
                res.statusCode = 204;
              } catch {
                res.statusCode = 400;
              }
              res.end();
            });
          });
        },
      ],
    },
    plugins: [
      pluginQRCode({
        schema(url) {
          // We use `?fullscreen=true` to open the page in LynxExplorer in full screen mode
          return `${url}?fullscreen=true`;
        },
      }),
      pluginReactLynx({
        // Web-like defaults: flex layout and inherited text styles (font, color, line-height).
        defaultDisplayLinear: false,
        enableCSSInheritance: true,
        // lynx-ui (Sheet, Switch, ...) runs its gestures on the new gesture system.
        enableNewGesture: true,
      }),
      pluginTypeCheck(),
    ],
  };
});
