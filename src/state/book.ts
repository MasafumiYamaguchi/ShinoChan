import { create } from 'zustand';

import type {
  Day,
  Door,
  Line,
  Memory,
  NoBook,
  NoForget,
  Usage,
} from '../door/client.js';
import { resume } from './chat.js';
import { currentDoor, forgetLink } from './link.js';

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

async function ask<T extends object>(
  request: (door: Door) => Promise<T | NoBook>,
): Promise<T | 'none' | 'failed'> {
  const door = currentDoor();
  const answer = door ? await request(door) : 'lost';
  if (typeof answer !== 'string') return answer;
  if (answer === 'removed') forgetLink();
  return answer === 'none' ? 'none' : 'failed';
}

// What is already on screen stays there while it is asked for again.
const again = (load: Load): Load => (load === 'ready' ? 'ready' : 'loading');

export async function loadDays() {
  set((s) => ({ daysLoad: again(s.daysLoad) }));
  const days = await ask((d) => d.days());
  set(
    typeof days === 'string' ? { daysLoad: days } : { days, daysLoad: 'ready' },
  );
}

export async function loadMemories() {
  set((s) => ({ memoriesLoad: again(s.memoriesLoad) }));
  const memories = await ask((d) => d.memories());
  set(
    typeof memories === 'string'
      ? { memoriesLoad: memories }
      : { memories, memoriesLoad: 'ready' },
  );
}

export async function loadUsage() {
  set((s) => ({ usageLoad: again(s.usageLoad) }));
  const usage = await ask((d) => d.usage());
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
    if (useBook.getState().day !== day) return;
    if (typeof page === 'string') return set({ dayLoad: page });
    lines.push(...page.lines);
    if (!page.before) break;
    before = page.before;
  }
  set({ lines: lines.reverse(), dayLoad: 'ready' });
}

export async function search(words: string) {
  const sought = words.trim();
  set({ sought, found: [], foundLoad: sought ? 'loading' : 'idle' });
  if (!sought) return;
  const found = await ask((d) => d.search(sought));
  if (useBook.getState().sought !== sought) return;
  set(
    typeof found === 'string'
      ? { foundLoad: found }
      : { found, foundLoad: 'ready' },
  );
}

export type ForgetAnswer = 'done' | Exclude<NoForget, 'removed'>;

// Takes a line and the rest of its exchange out of her memory, and then off every screen
// of this app.
export async function forget(line: string): Promise<ForgetAnswer> {
  const answer = await (currentDoor()?.forget(line) ?? 'lost');
  if (answer === 'removed') {
    forgetLink();
    return 'lost';
  }
  if (answer === 'busy' || answer === 'sleeping' || answer === 'starting')
    return answer;
  // No answer: it may have been done. Show what the PC has now, either way.
  if (typeof answer !== 'string') {
    const gone = new Set(answer.lines);
    const left = (l: Line) => !gone.has(l.id);
    set((s) => ({ lines: s.lines.filter(left), found: s.found.filter(left) }));
  }
  void loadDays();
  void loadMemories();
  void resume(true);
  return typeof answer === 'string' ? answer : 'done';
}

// For the tests and the dev scenes.
export const resetBook = () => set(START, true);
