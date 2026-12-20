import { create } from 'zustand';

import type { Door, NoTrash, TrashedApp } from '../door/client.js';
import { appsWords, loadApps, useApps } from './apps.js';
import type { Load } from './book.js';
import { currentDoor, forgetLink, useLink } from './link.js';

// The tool box's trash (docs/connection.md, 「道具箱のごみ箱」): what was deleted stays 7 days,
// and can be put back one by one or all at once.

type TrashState = {
  list: TrashedApp[];
  load: Load;
  // What is being put back: ids, or 'all'.
  busy: string[] | 'all' | null;
  // Why the last one did not work.
  why: string | null;
};

const START: TrashState = { list: [], load: 'idle', busy: null, why: null };
export const useTrash = create<TrashState>(() => START);
const set = useTrash.setState;

let reading = 0;

async function ask<T>(
  request: (door: Door) => Promise<T | NoTrash>,
): Promise<T | NoTrash | null> {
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

export async function loadTrash() {
  const me = ++reading;
  set((s) => ({ load: s.load === 'ready' ? 'ready' : 'loading' }));
  const answer = await ask((d) => d.trash());
  if (answer === null || me !== reading) return;
  if (typeof answer === 'string') {
    set({
      load: answer === 'none' || answer === 'no-memory' ? 'none' : 'failed',
    });
    return;
  }
  set({ list: answer, load: 'ready' });
}

// Puts these (or all) back. null: done; else why not.
export async function restoreTrash(
  what: string[] | 'all',
): Promise<string | null> {
  if (useTrash.getState().busy) return null;
  set({ busy: what, why: null });
  const answer = await ask((d) =>
    d.restoreTrash(what === 'all' ? { all: true } : { ids: what }),
  );
  if (answer === null) return null;
  set({ busy: null });
  if (typeof answer === 'string') {
    const why = appsWords(answer);
    set({ why });
    return why;
  }
  // What was put back (and what the trash did not have: gone from it already) leaves the list.
  const gone = new Set([
    ...answer.restored.map((a) => a.id),
    ...answer.missing,
  ]);
  set((s) => ({ list: s.list.filter((a) => !gone.has(a.id)) }));
  // The tool box shows them again.
  if (useApps.getState().load !== 'idle') void loadApps();
  return null;
}

useLink.subscribe((now, before) => {
  if (now.nth !== before.nth) resetTrash();
});

export function resetTrash() {
  reading++;
  set(START, true);
}
