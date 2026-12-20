import { type Failure, lastFailure, type PairFailure } from '../door/client.js';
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
// unwell: something inside the PC is down (the last turn's done said so): she is there,
// but cannot answer well.
export function presenceLine(
  link: { status: string; presence: LinkPresence },
  thinking: boolean,
  unwell = false,
): string {
  if (link.status !== 'linked') return '未接続';
  switch (link.presence.state) {
    case 'unreachable':
      return 'オフライン';
    case 'sleeping':
      return 'おやすみ中';
    case 'starting':
      return '起動中';
    case 'busy':
      return 'PC で会話中';
    default:
      return thinking ? '考えています' : unwell ? '体調不良' : 'オンライン';
  }
}

export const isHere = (
  link: { status: string; presence: LinkPresence },
  unwell = false,
) =>
  link.status === 'linked' &&
  ((link.presence.state === 'ready' && !unwell) ||
    link.presence.state === 'busy');

// A network error by the exception the Android host names (HttpService.kt, OkHttp).
const NET: [RegExp, string][] = [
  [/SocketTimeout|InterruptedIO|timed? ?out/i, '接続タイムアウト'],
  [/SSL|TLS|Cert/i, 'TLS エラー'],
  [/UnknownHost/i, '名前解決エラー（DNS）'],
  [/NoRouteToHost/i, 'ホストへの経路がありません'],
  [/ConnectException|refused/i, '接続を拒否されました'],
];

// What went wrong, as the cause: a status, a timeout, the exception's class.
export function failureWords(f: Failure): string {
  switch (f.kind) {
    case 'timeout':
      return `応答タイムアウト（${f.seconds} 秒）`;
    case 'http':
      return `HTTP ${f.status}${f.error ? ` ${f.error}` : ''}`;
    case 'shape':
      return `応答の形式エラー（HTTP ${f.status}）`;
    case 'net': {
      const kind =
        NET.find(([re]) => re.test(f.what))?.[1] ?? 'ネットワークエラー';
      const cls = /(\w+(?:Exception|Error))\b/.exec(f.what)?.[1];
      return cls ? `${kind}（${cls}）` : kind;
    }
  }
}

// The last request that came to nothing.
export const lostWords = () => `通信エラー: ${failureWords(lastFailure())}`;

// The PC's answers to /v1/pair (403 wrong, 429 over, 409 full).
export function pairWords(f: PairFailure): string {
  switch (f) {
    case 'bad-place':
      return 'アドレスの形式が正しくありません';
    case 'wrong':
      return 'コードが一致しません（HTTP 403 wrong）';
    case 'over':
      return 'コードが無効です。期限切れか試行回数の上限です（HTTP 429 over）';
    case 'full':
      return '接続できる端末数の上限（8 台）に達しています（HTTP 409 full）';
    case 'rejected':
      return `PC に拒否されました（${failureWords(lastFailure())}）`;
    case 'unreachable':
      return lostWords();
  }
}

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

// The kinds of the PC's ledger, in the app's own words (docs/connection.md, 「費用と暴走止め」).
// A kind this app does not know has the PC's own label.
const COST_KINDS: Record<string, string> = {
  owner: '本人',
  plan: '時刻の頼み',
  watch: '見張り',
  room: '作業部屋',
  app: 'ミニアプリ',
  picture: '写真',
  reminder: 'リマインド',
  voice_think: '声（考える）',
  voice_clerk: '声（係）',
  night: '夜の整理',
  front: '前の席',
  other: 'その他',
};
export const costKindWords = (kind: string, label: string) =>
  COST_KINDS[kind] ?? (label || kind);

// "$0.90・6回", and "¥12・20回".
export const costAmount = (
  n: number,
  count: number,
  money: (n: number) => string,
) => `${money(n)}・${count}回`;

// "12/20" of "2026-12-20".
export const dayShort = (day: string) =>
  `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
