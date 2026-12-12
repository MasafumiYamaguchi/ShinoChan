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

// "今日 21:04", or "12月13日 21:04" on another day.
export function dateLabel(at: number, now = Date.now()): string {
  const d = new Date(at);
  const clock = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  const today = new Date(now).toDateString() === d.toDateString();
  return `${today ? '今日' : `${d.getMonth() + 1}月${d.getDate()}日`} ${clock}`;
}
