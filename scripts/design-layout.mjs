// Measures the design system's mock screens: for each scene in design/probe-map.json,
// opens the preview in a headless browser (Edge, or Playwright's Chromium), and writes
// design/layout/<scene>.json with each named element's rect relative to the mock phone.
// The mock source is the design system artifact, kept locally in design/source/
// (git-ignored). Run after the design changes: node scripts/design-layout.mjs
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { chromium } from 'playwright-core';

const root = join(import.meta.dirname, '..');
const source =
  process.env.SHINOCHAN_DESIGN_DIR ?? join(root, 'design', 'source');
const map = JSON.parse(
  readFileSync(join(root, 'design', 'probe-map.json'), 'utf8'),
);
const outDir = join(root, 'design', 'layout');

if (!existsSync(join(source, 'components', 'bundle.css'))) {
  console.error(
    `No design source at ${source} (copy the design system's project folder there).`,
  );
  process.exit(1);
}

// The mocks' tokens: the app's generated tokens (same design/tokens.json) on the body,
// and the app's own font files in place of the web font the mocks import.
const fonts = join(root, 'src', 'assets', 'fonts');
const face = (w, file) =>
  `@font-face{font-family:"M PLUS Rounded 1c";font-weight:${w};src:url("${pathToFileURL(join(fonts, file)).href}");}`;
const css = [
  face(400, 'MPLUSRounded1c-Regular.subset.ttf'),
  face(500, 'MPLUSRounded1c-Medium.subset.ttf'),
  face(700, 'MPLUSRounded1c-Bold.subset.ttf'),
  face(800, 'MPLUSRounded1c-ExtraBold.subset.ttf'),
  readFileSync(join(root, 'src', 'styles', 'tokens.css'), 'utf8'),
  ':root, body { --font-rounded: "M PLUS Rounded 1c", sans-serif; }',
  readFileSync(join(source, 'components', 'bundle.css'), 'utf8').replace(
    /@import url\([^)]*\);?/g,
    '',
  ),
].join('\n');

async function launch() {
  try {
    return await chromium.launch({ channel: 'msedge' });
  } catch {
    return await chromium.launch();
  }
}

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 600, height: 1000 } });
// The mocks only need local files; images from the artifact host are left out.
await page.route(/^https?:/, (r) => r.abort());
mkdirSync(outDir, { recursive: true });

for (const [scene, def] of Object.entries(map.scenes)) {
  const elements = { ...def.elements };
  for (const group of def.include ?? []) Object.assign(elements, map[group]);
  const html = readFileSync(
    join(source, 'components', def.preview, 'preview.html'),
    'utf8',
  )
    .replace(/<!--[\s\S]*?-->/, '')
    .replace('<head>', () => `<head><style>${css}</style>`)
    .replace('<body', '<body class="theme-light"');
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const result = await page.evaluate(
    ({ phoneSel, elements }) => {
      const pick = (sel) => {
        const m = /^(.*)@(\d+)$/.exec(sel);
        return m
          ? document.querySelectorAll(m[1])[Number(m[2])]
          : document.querySelector(sel);
      };
      const phone = document.querySelector(phoneSel).getBoundingClientRect();
      const rects = {};
      const missing = [];
      for (const [name, sel] of Object.entries(elements)) {
        const el = pick(sel);
        if (!el) {
          missing.push(name);
          continue;
        }
        const r = el.getBoundingClientRect();
        const round = (n) => Math.round(n * 10) / 10;
        rects[name] = {
          x: round(r.left - phone.left),
          y: round(r.top - phone.top),
          w: round(r.width),
          h: round(r.height),
        };
      }
      return { phone: { w: phone.width, h: phone.height }, rects, missing };
    },
    { phoneSel: map.phone, elements },
  );
  if (result.missing.length)
    console.warn(`${scene}: not in the mock: ${result.missing.join(', ')}`);
  writeFileSync(
    join(outDir, `${scene}.json`),
    `${JSON.stringify({ scene, preview: def.preview, ...result, missing: undefined }, null, 2)}\n`,
  );
  console.log(`${scene}: ${Object.keys(result.rects).length} elements`);
}
await browser.close();
// Drop layouts of scenes no longer in the map.
for (const f of readdirSync(outDir)) {
  if (f.endsWith('.json') && !(f.slice(0, -5) in map.scenes))
    console.warn(`stale: design/layout/${f}`);
}
