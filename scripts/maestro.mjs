// Runs the Maestro flows in .maestro/ against the dev build on a phone connected over adb
// (USB or wireless debugging). Start `npm run dev` first.
//
//   node scripts/maestro.mjs tour      walk every scene; screenshots to .maestro-out/shots/,
//                                      and the layout probe reports to .probe/
//   node scripts/maestro.mjs baseline  copy those screenshots to .maestro/baseline/ (after
//                                      the screens match the design: the approved look)
//   node scripts/maestro.mjs visual    walk again and compare with the baseline
//   node scripts/maestro.mjs <args>    anything else goes to maestro as is
//
// Maestro lives in .tools/maestro-<version>/ (git-ignored). Its analytics are turned off.
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';

import { DEV_PORT, devHost } from './dev-host.mjs';

const root = join(import.meta.dirname, '..');
const tools = join(root, '.tools');
const dir = existsSync(tools)
  ? readdirSync(tools)
      .filter((d) => /^maestro-\d+(\.\d+)*$/.test(d))
      // Highest version, numerically (2.13 after 2.9).
      .sort((a, b) =>
        a.slice(8).localeCompare(b.slice(8), 'en', { numeric: true }),
      )
      .at(-1)
  : undefined;
if (!dir) {
  console.error('Maestro is not in .tools/ (see docs/visual-testing.md).');
  process.exit(1);
}
const bin = join(
  tools,
  dir,
  'maestro',
  'bin',
  process.platform === 'win32' ? 'maestro.bat' : 'maestro',
);

const host = devHost();
if (!host) {
  console.error(
    'No address the phone can reach (Tailscale / LAN): set SHINOCHAN_DEV_HOST.',
  );
  process.exit(1);
}
const env = {
  ...process.env,
  MAESTRO_CLI_NO_ANALYTICS: '1',
  MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true',
};
const flowEnv = [
  '-e',
  `APP_ID=${process.env.SHINOCHAN_APP_ID ?? 'com.lynx.explorer'}`,
  // Lynx Explorer opens lynx://open?url=<bundle URL>; shot.yaml appends the scene name.
  '-e',
  `OPEN_PREFIX=lynx://open?url=${encodeURIComponent(`http://${host}:${DEV_PORT}/main.lynx.bundle?fullscreen=true&scene=`)}`,
];
const out = join(root, '.maestro-out');
const shots = join(out, 'shots');
const baseline = join(root, '.maestro', 'baseline');
// Absolute, so it does not matter what Maestro resolves assertScreenshot's path against.
flowEnv.push('-e', `BASELINE=${baseline}`);

function maestro(args) {
  const r = spawnSync(bin, args, {
    cwd: root,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  return r.status ?? 1;
}

// A locked or sleeping phone still "passes" every step, with black screenshots: refuse.
function assertScreenOn() {
  const adb = (args) => {
    const r = spawnSync('adb', ['shell', ...args], { encoding: 'utf8' });
    if (r.error || r.status !== 0) {
      console.error(
        `adb failed (${r.error?.message ?? r.stderr.trim()}). One phone attached? (ANDROID_SERIAL picks one)`,
      );
      process.exit(1);
    }
    return r.stdout;
  };
  const power = adb(['dumpsys', 'power']);
  const awake = /mWakefulness=Awake/.test(power);
  const locked = /isKeyguardShowing=true/.test(adb(['dumpsys', 'window']));
  if (!awake || locked) {
    console.error(
      `The phone is ${awake ? 'locked' : 'asleep'}: unlock it and keep the screen on, then run again.`,
    );
    process.exit(1);
  }
}

// Maestro keeps takeScreenshot's files inside each run's folder
// (.maestro-out/<run>/<flow>/takeScreenshot/<name>.png): copy the newest run's into shots/.
function runDirs() {
  if (!existsSync(out)) return new Set();
  return new Set(
    readdirSync(out, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== 'shots')
      .map((d) => d.name),
  );
}

// The run folder this tour made (the one that was not there before it).
function collectShots(before) {
  const run = [...runDirs()]
    .filter((d) => !before.has(d))
    .sort()
    .at(-1);
  if (!run) return 0;
  let n = 0;
  for (const f of readdirSync(join(out, run), { recursive: true })) {
    const rel = String(f);
    if (!rel.endsWith('.png') || !/[\\/]takeScreenshot[\\/]/.test(rel))
      continue;
    copyFileSync(join(out, run, rel), join(shots, rel.split(/[\\/]/).at(-1)));
    n++;
  }
  return n;
}

const [cmd, ...rest] = process.argv.slice(2);
let status = 0;
if (cmd === 'tour' || cmd === 'visual') {
  assertScreenOn();
  // Old screenshots must not pass for this run's.
  rmSync(shots, { recursive: true, force: true });
  mkdirSync(shots, { recursive: true });
  const before = runDirs();
  status = maestro([
    'test',
    '.maestro/tour.yaml',
    '--test-output-dir',
    out,
    ...flowEnv,
    '-e',
    `MODE=${cmd === 'visual' ? 'assert' : 'take'}`,
    ...rest,
  ]);
  if (cmd === 'tour' && status !== 0) {
    console.error('The tour failed: no screenshots collected.');
  } else if (cmd === 'tour') {
    const n = collectShots(before);
    console.log(
      `${n} screenshot(s) in .maestro-out/shots/. Next: npm run layout:compare`,
    );
  }
} else if (cmd === 'baseline') {
  const pngs = existsSync(shots)
    ? readdirSync(shots).filter((f) => f.endsWith('.png'))
    : [];
  if (pngs.length === 0) {
    console.error(
      'No screenshots in .maestro-out/shots/: run `npm run e2e:tour` first.',
    );
    process.exit(1);
  }
  mkdirSync(baseline, { recursive: true });
  for (const f of pngs) copyFileSync(join(shots, f), join(baseline, f));
  console.log(
    `Baseline updated: ${pngs.length} screenshot(s) in .maestro/baseline/`,
  );
} else {
  status = maestro([cmd, ...rest].filter(Boolean));
}
process.exit(status);
