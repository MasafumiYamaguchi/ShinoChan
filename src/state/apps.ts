import { create } from 'zustand';

import type { AppInfo, AppJob, Door, NoApps } from '../door/client.js';
import { apps as host, type OpenResult, openFailure } from '../native/apps.js';
import { useTheme } from '../theme/store.js';
import type { Load } from './book.js';
import { checkNow, currentDoor, forgetLink, pause, useLink } from './link.js';
import { tellMe } from './ui.js';
import { failureWords, lostWords } from './words.js';

// The mini-apps on the PC (the tool box), the jobs that make them, and opening one in the
// host's closed WebView (docs/connection.md, 「道具」). The page never has an app's HTML or
// its saved values: the host fetches those itself.

type AppsState = {
  list: AppInfo[];
  // The job going on, or the last one of a day.
  job: AppJob | null;
  load: Load;
  // Why there are none ('none' when the PC has no apps, 'no-memory' when her memory is off).
  off: 'none' | 'no-memory' | null;
  // What is known of the jobs the conversation's cards name. 'off': the PC no longer has
  // apps (or her memory is off), so it cannot say.
  jobs: Record<string, AppJob | 'unknown' | 'off'>;
  // Being opened now.
  opening: string | null;
};

const START: AppsState = {
  list: [],
  job: null,
  load: 'idle',
  off: null,
  jobs: {},
  opening: null,
};
export const useApps = create<AppsState>(() => START);
const set = useApps.setState;

// null: another link came meanwhile, or the PC no longer knows the phone.
async function ask<T>(
  request: (door: Door) => Promise<T | NoApps>,
): Promise<T | NoApps | null> {
  const door = currentDoor();
  if (!door) return 'lost';
  const answer = await request(door);
  if (door !== currentDoor()) return null;
  if (answer === 'removed') {
    forgetLink(door);
    return null;
  }
  return answer;
}

const loadOf = (a: NoApps): Load =>
  a === 'none' || a === 'no-memory' ? 'none' : 'failed';

export async function loadApps() {
  set((s) => ({ load: s.load === 'ready' ? 'ready' : 'loading' }));
  const answer = await ask((d) => d.apps());
  if (answer === null) return;
  if (typeof answer === 'string') {
    const off = answer === 'none' || answer === 'no-memory' ? answer : null;
    set({ load: loadOf(answer), off, ...(off ? { list: [], job: null } : {}) });
    return;
  }
  set((s) => ({
    list: answer.apps,
    job: answer.job,
    load: 'ready',
    off: null,
    jobs: answer.job ? { ...s.jobs, [answer.job.job]: answer.job } : s.jobs,
  }));
  if (answer.job?.state === 'writing') watchJob(answer.job.job);
}
export const NO_MEMORY =
  '記憶が off のため道具は使えません（HTTP 404 no_memory）';
export const NO_APPS = 'PC 側で道具機能が無効です（HTTP 404 no_route）';
export const UNKNOWN_APP = '道具が見つかりません（HTTP 404 unknown）';

// Why an apps route gave nothing, as its cause.
export function appsWords(a: NoApps | 'unknown' | 'no-previous'): string {
  switch (a) {
    case 'none':
      return NO_APPS;
    case 'no-memory':
      return NO_MEMORY;
    case 'unknown':
      return UNKNOWN_APP;
    case 'no-previous':
      return '前の版がありません（HTTP 409 no_previous）';
    case 'starting':
      return 'PC が起動処理中です（HTTP 503 starting）';
    case 'removed':
      return REMOVED;
    case 'lost':
      return lostWords();
  }
}
const REMOVED = 'この端末の登録が PC にありません（HTTP 401 unauthorized）';

// null: done (or there is nothing to say: another link came meanwhile); else why not.
export async function removeApp(id: string): Promise<string | null> {
  const answer = await ask((d) => d.deleteApp(id));
  if (answer === null) return null;
  if (answer === 'done' || answer === 'unknown') {
    set((s) => ({ list: s.list.filter((a) => a.id !== id) }));
    return null;
  }
  return appsWords(answer);
}

// null: done; else why not.
export async function previousApp(id: string): Promise<string | null> {
  const answer = await ask((d) => d.previousApp(id));
  if (answer === null) return null;
  if (typeof answer === 'object') {
    set((s) => ({ list: s.list.map((a) => (a.id === id ? answer : a)) }));
    return null;
  }
  if (answer === 'unknown') void loadApps();
  return appsWords(answer);
}

export async function cancelJob(job: string) {
  const door = currentDoor();
  if (!door) return;
  await door.cancelJob(job);
  checkJobs();
}

// --- Jobs the conversation's cards follow ------------------------------------------------

const WATCH_MS = 4_000;
// The watch in charge, and whether one is going.
let round = 0;
let running = false;
let wanted = new Set<string>();

// A job to follow until it is done or failed.
export function watchJob(job: string) {
  wanted.add(job);
  const known = useApps.getState().jobs[job];
  if (typeof known === 'string' || (known && known.state !== 'writing')) {
    wanted.delete(job);
    return;
  }
  startWatch();
}
function startWatch() {
  if (running || !wanted.size) return;
  running = true;
  void watch(++round);
}
// Ask now, not at the next round.
export const checkJobs = () => (running ? checkNow() : startWatch());

async function watch(mine: number) {
  try {
    while (mine === round && wanted.size) {
      for (const job of [...wanted]) {
        const answer = await ask((d) => d.job(job));
        if (mine !== round || answer === null) return;
        if (answer === 'unknown' || typeof answer === 'object') {
          set((s) => ({ jobs: { ...s.jobs, [job]: answer } }));
          if (answer === 'unknown' || answer.state !== 'writing') {
            wanted.delete(job);
            // An app came (or did not): the list is read again where it is shown.
            if (useApps.getState().load !== 'idle') void loadApps();
          }
        } else if (answer === 'none' || answer === 'no-memory') {
          set((s) => ({ jobs: { ...s.jobs, [job]: 'off' } }));
          wanted.delete(job);
        }
      }
      if (wanted.size) await pause(WATCH_MS);
    }
  } finally {
    if (mine === round) running = false;
  }
}

// --- Opening one ----------------------------------------------------------------------------

const OPEN_WORDS: Record<
  Exclude<OpenResult, 'ok' | 'cancelled' | 'lost'>,
  string
> = {
  unknown: UNKNOWN_APP,
  none: NO_APPS,
  'no-memory': NO_MEMORY,
  removed: REMOVED,
  'old-webview': 'WebView のバージョンが古いため開けません',
  unsupported: 'このホストは道具の表示に対応していません',
  blocked: '送る前の確認を表示中のため開けません',
};
const openWords = (r: Exclude<OpenResult, 'ok' | 'cancelled'>) => {
  if (r !== 'lost') return OPEN_WORDS[r];
  const f = openFailure();
  return `通信エラー: ${f ? failureWords(f) : '応答がありません'}`;
};

// Each open's own number: an open that was given up (and the same app opened again) does
// not touch the one after it.
let openNth = 0;

export async function openApp(id: string) {
  if (useApps.getState().opening) return;
  const nth = ++openNth;
  const mine = () => nth === openNth && useApps.getState().opening === id;
  set({ opening: id });
  try {
    const result = await host.open(id, useTheme.getState().theme);
    if (result === 'ok') {
      // The PC dates its being opened: the list goes by that.
      if (useApps.getState().load === 'ready') void loadApps();
      return;
    }
    if (result === 'cancelled' || !mine()) return;
    if (result === 'unknown') {
      set((s) => ({ list: s.list.filter((a) => a.id !== id) }));
    }
    tellMe(openWords(result));
  } finally {
    if (mine()) set({ opening: null });
  }
}

// The app being opened is not wanted any more (cancelled, or the user went elsewhere): the
// host drops it if it comes.
export function cancelOpening() {
  if (!useApps.getState().opening) return;
  openNth++;
  host.cancelOpen();
  set({ opening: null });
}

// A new link: what the one before had is not this one's.
useLink.subscribe((now, before) => {
  if (now.nth === before.nth) return;
  resetApps();
});

export function resetApps() {
  round++;
  running = false;
  wanted = new Set();
  set(START, true);
}
