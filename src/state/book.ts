import { create } from 'zustand';

import type {
  Day,
  Door,
  Line,
  Memory,
  NoBook,
  NoForget,
  ToForget,
  Usage,
} from '../door/client.js';
import { resume } from './chat.js';
import { currentDoor, forgetLink, useLink } from './link.js';
import { dropNotice } from './notices.js';
import { dropSurfaces } from './surfaces.js';

// What the PC keeps: the days there were conversations, one day's lines, what a search
// found, what she remembers, and what the month has cost. Asked for when a screen opens.

// 'none': there is no memory on the PC to show.
export type Load = 'idle' | 'loading' | 'ready' | 'none' | 'failed';

type BookState = {
  days: Day[];
  daysLoad: Load;
  // The day that is open, oldest line first.
  day: string | null;
  lines: Line[];
  dayLoad: Load;
  // The words the results are for.
  sought: string;
  found: Line[];
  foundLoad: Load;
  memories: Memory[];
  memoriesLoad: Load;
  usage: Usage | null;
  usageLoad: Load;
};

const START: BookState = {
  days: [],
  daysLoad: 'idle',
  day: null,
  lines: [],
  dayLoad: 'idle',
  sought: '',
  found: [],
  foundLoad: 'idle',
  memories: [],
  memoriesLoad: 'idle',
  usage: null,
  usageLoad: 'idle',
};
export const useBook = create<BookState>(() => START);
const set = useBook.setState;

// null: nothing to show for it any more.
async function ask<T extends object>(
  request: (door: Door) => Promise<T | NoBook>,
): Promise<T | 'none' | 'failed' | null> {
  const door = currentDoor();
  const answer = door ? await request(door) : 'lost';
  // Another link came meanwhile: this answer is the old one's.
  if (door !== currentDoor()) return null;
  if (typeof answer !== 'string') return answer;
  if (answer === 'removed') forgetLink(door);
  return answer === 'none' ? 'none' : 'failed';
}

// What is already on screen stays there while it is asked for again.
const again = (load: Load): Load => (load === 'ready' ? 'ready' : 'loading');

export async function loadDays() {
  set((s) => ({ daysLoad: again(s.daysLoad) }));
  const days = await ask((d) => d.days());
  if (days === null) return;
  set(
    typeof days === 'string' ? { daysLoad: days } : { days, daysLoad: 'ready' },
  );
}

export async function loadMemories() {
  set((s) => ({ memoriesLoad: again(s.memoriesLoad) }));
  const memories = await ask((d) => d.memories());
  if (memories === null) return;
  set(
    typeof memories === 'string'
      ? { memoriesLoad: memories }
      : { memories, memoriesLoad: 'ready' },
  );
}

export async function loadUsage() {
  set((s) => ({ usageLoad: again(s.usageLoad) }));
  const usage = await ask((d) => d.usage());
  if (usage === null) return;
  set(
    typeof usage === 'string'
      ? { usageLoad: usage }
      : { usage, usageLoad: 'ready' },
  );
}

const PAGE = 100;
// A day of 2,000 lines is read to the end; there is no such day.
const MAX_PAGES = 20;

export async function openDay(day: string) {
  set((s) =>
    s.day === day
      ? { dayLoad: again(s.dayLoad) }
      : { day, lines: [], dayLoad: 'loading' },
  );
  const lines: Line[] = [];
  let before: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await ask((d) => d.history({ day, limit: PAGE, before }));
    // Another day was opened meanwhile.
    if (page === null || useBook.getState().day !== day) return;
    if (typeof page === 'string') return set({ dayLoad: page });
    lines.push(...page.lines);
    if (!page.before) break;
    before = page.before;
  }
  set({ lines: lines.reverse(), dayLoad: 'ready' });
}

export async function search(words: string) {
  const sought = words.trim();
  set((s) =>
    s.sought === sought && s.foundLoad === 'ready'
      ? s
      : { sought, found: [], foundLoad: sought ? 'loading' : 'idle' },
  );
  if (!sought) return;
  const found = await ask((d) => d.search(sought));
  if (found === null || useBook.getState().sought !== sought) return;
  set(
    typeof found === 'string'
      ? { foundLoad: found }
      : { found, foundLoad: 'ready' },
  );
}

// 'unsure': gone, but the PC is still checking that nothing of it is left.
export type ForgetAnswer = 'done' | 'unsure' | Exclude<NoForget, 'removed'>;

// Takes a line and the rest of its exchange (or one of the things she keeps) out of her
// memory, and then off every screen of this app.
export async function forget(what: ToForget): Promise<ForgetAnswer> {
  const door = currentDoor();
  const answer = await (door?.forget(what) ?? 'lost');
  if (answer === 'removed') {
    forgetLink(door);
    return 'lost';
  }
  // Nothing was done.
  if (answer === 'busy' || answer === 'sleeping' || answer === 'starting')
    return answer;
  // A notice is not in the book: only it goes.
  if ('notice' in what) {
    if (typeof answer !== 'string' || answer === 'unknown')
      dropNotice(what.notice);
    if (typeof answer === 'string') return answer;
    return answer.done ? 'done' : 'unsure';
  }
  if (typeof answer !== 'string') {
    const gone = new Set(answer.lines);
    const left = (l: Line) => !gone.has(l.id);
    // A surface under one of these lines goes with it.
    dropSurfaces({ ids: gone });
    set((s) => ({
      lines: s.lines.filter(left),
      found: s.found.filter(left),
      memories: s.memories.filter(
        (m) => !('memory' in what && m.id === what.memory),
      ),
    }));
  }
  // With no answer it may have been done. What the PC has now is shown, either way.
  const { day, sought } = useBook.getState();
  void loadDays();
  void loadMemories();
  if (day) void openDay(day);
  if (sought) void search(sought);
  if ('line' in what) void resume(true);
  if (typeof answer === 'string') return answer;
  return answer.done ? 'done' : 'unsure';
}

// Another link: nothing of the one before is shown as this one's.
useLink.subscribe((now, before) => {
  if (now.nth > before.nth) resetBook();
});

// For the tests and the dev scenes.
export const resetBook = () => set(START, true);
