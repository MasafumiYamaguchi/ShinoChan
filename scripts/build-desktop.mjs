// The desktop host, ready to run by itself (docs/desktop-host.md): dist-desktop/ holds the
// host's files, its pages, Lynx's web platform, the app and the fonts. No node_modules.
//
//   node scripts/build-desktop.mjs
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { appVersion } from './version.mjs';
import { buildWeb, CORE } from './web-build.mjs';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'dist-desktop');
const WEB = join(OUT, 'web');
const WORK = join(ROOT, '.maestro-out', 'desktop-build');

const git = (...args) => {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};

rmSync(OUT, { recursive: true, force: true });
rmSync(WORK, { recursive: true, force: true });
mkdirSync(join(WEB, 'app'), { recursive: true });

// The real app only: it reports no layout anywhere.
copyFileSync(
  await buildWeb({ dist: WORK, probeUrl: '' }),
  join(WEB, 'app', 'main.web.bundle'),
);
cpSync(join(CORE, 'static'), join(WEB, 'static'), {
  recursive: true,
  // Only what is loaded: no source maps or licence side files.
  filter: (from) => !/\.(map|LICENSE\.txt)$/.test(from),
});
mkdirSync(join(WEB, 'fonts'));
const fonts = join(ROOT, 'src', 'assets', 'fonts');
for (const name of readdirSync(fonts))
  if (/\.(ttf|txt)$/.test(name))
    copyFileSync(join(fonts, name), join(WEB, 'fonts', name));
for (const name of [
  'modules.js',
  'app.js',
  'connect.js',
  'shell.css',
  'room.js',
  'room-core.js',
  'room.css',
])
  copyFileSync(join(ROOT, 'desktop', 'web', name), join(WEB, name));
copyFileSync(
  join(ROOT, 'src', 'styles', 'tokens.css'),
  join(WEB, 'tokens.css'),
);
for (const name of readdirSync(join(ROOT, 'desktop')))
  if (name.endsWith('.mjs'))
    copyFileSync(join(ROOT, 'desktop', name), join(OUT, name));
const icon = join(ROOT, 'src', 'assets', 'art', 'shino-icon.jpg');
if (existsSync(icon)) {
  copyFileSync(icon, join(OUT, 'icon.jpg'));
  copyFileSync(icon, join(WEB, 'icon.jpg'));
}

const version = appVersion();
writeFileSync(
  join(OUT, 'package.json'),
  `${JSON.stringify({ name: 'shinochan-desktop', productName: 'ShinoChan', version, type: 'module', main: 'main.mjs', private: true }, null, 2)}\n`,
);
const commit = git('rev-parse', 'HEAD');
writeFileSync(
  join(OUT, 'build-info.json'),
  `${JSON.stringify(
    {
      version,
      commit: commit || 'unknown',
      dirty: commit ? git('status', '--porcelain') !== '' : false,
      built: new Date().toISOString(),
    },
    null,
    2,
  )}\n`,
);
rmSync(WORK, { recursive: true, force: true });
console.log(`dist-desktop: ${version} ${commit.slice(0, 7) || 'unknown'}`);
