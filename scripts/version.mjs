// What the settings screen shows as this build (src/state/version.ts): the version is the
// Android app's (android/app/build.gradle.kts versionName), the build is the commit it was
// made from, with + when the tree had changes not committed, and the day it was made.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

function git(...args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

export function appVersion() {
  const gradle = readFileSync(
    join(ROOT, 'android', 'app', 'build.gradle.kts'),
    'utf8',
  );
  return /versionName\s*=\s*"([^"]+)"/.exec(gradle)?.[1] ?? '?';
}

export function versionDefine() {
  const commit = git('rev-parse', '--short=7', 'HEAD');
  const dirty = commit && git('status', '--porcelain') !== '' ? '+' : '';
  const day = new Date().toISOString().slice(0, 10);
  return {
    __APP_VERSION__: JSON.stringify(appVersion()),
    __APP_BUILD__: JSON.stringify(`${commit || 'unknown'}${dirty} ${day}`),
  };
}
