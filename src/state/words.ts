import type { PairFailure } from '../door/client.js';
import type { LinkPresence } from './link.js';

// What the app says about how she is.

// When she wakes, in this phone's time: "朝 8:00". PrimJS has no Intl.
export function wakeTime(until: string | undefined): string | null {
  if (!until) return null;
  const at = new Date(until);
  if (Number.isNaN(at.getTime())) return null;
  const hour = at.getHours();
  const clock = `${hour}:${String(at.getMinutes()).padStart(2, '0')}`;
  return hour >= 4 && hour < 11 ? `朝 ${clock}` : clock;
}

// "今日", "昨日", "12月11日(金)"; with the year when it is another one.
export function dayLabel(day: string, now = Date.now()): string {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  const today = new Date(now);
  const ago = Math.round(
    (new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    ).getTime() -
      new Date(y, m - 1, d).getTime()) /
      86_400_000,
  );
  if (ago === 0) return '今日';
  if (ago === 1) return '昨日';
  const week = '日月火水木金土'[new Date(y, m - 1, d).getDay()];
  const year = y === today.getFullYear() ? '' : `${y}年`;
  return `${year}${m}月${d}日(${week})`;
}

// The PC's days are Tokyo's, whatever this phone's clock says.
export const dayOf = (at: number) =>
  new Date(at + 9 * 3_600_000).toISOString().slice(0, 10);

// "¥1,234" and "$18.80". PrimJS has no Intl.
export const yen = (n: number) =>
  `¥${String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',')}`;
export const dollars = (n: number) => `$${n.toFixed(2)}`;

// The line under her name.
export function presenceLine(
  link: { status: string; presence: LinkPresence },
  thinking: boolean,
): string {
  if (link.status !== 'linked') return '未接続';
  switch (link.presence.state) {
    case 'unreachable':
      return '届きません';
    case 'sleeping':
      return '眠っています';
    case 'starting':
      return '支度中';
    case 'busy':
      return 'PC で話しています';
    default:
      return thinking ? '考えています' : 'オンライン';
  }
}

export const isHere = (link: { status: string; presence: LinkPresence }) =>
  link.status === 'linked' &&
  (link.presence.state === 'ready' || link.presence.state === 'busy');

export const PAIR_FAILURE: Record<PairFailure, string> = {
  wrong: '数字が違います。PC の画面をもう一度見てください。',
  over: 'この数字は使えなくなりました。PC で新しい数字を出してください。',
  full: 'もう 8 台つないでいます。PC の画面で 1 台外してください。',
  unreachable: 'PC に届きません。場所の文字と、PC のアプリを確かめてください。',
  rejected: 'PC がこのアプリを受け付けませんでした。',
};

export function clockOf(at: number): string {
  const d = new Date(at);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// "今日 21:04", or "12月13日 21:04" on another day.
export function dateLabel(at: number, now = Date.now()): string {
  const d = new Date(at);
  const clock = clockOf(at);
  const today = new Date(now).toDateString() === d.toDateString();
  return `${today ? '今日' : `${d.getMonth() + 1}月${d.getDate()}日`} ${clock}`;
}
