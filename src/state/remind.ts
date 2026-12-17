import { BIDI, PHONE_REMIND_TEXT_MAX } from '../door/client.js';
import { apps } from '../native/apps.js';
import { currentDoor, forgetLink, pause } from './link.js';
import { tellMe } from './ui.js';
import { lostWords } from './words.js';

// A reminder from a surface's button (shino-1): the words and the time as the button gives
// them, shown by the phone's own question, and made by the PC only once 「入れる」 is pressed.
// She is not asked: the model does not hear of it (docs/connection.md, 「画面の拡張 shino-1」).

// A time with its offset, as the PC takes it: from one with an offset (or Z), or a time of
// this phone's zone as a DateTimeInput writes it (2026-12-17T15:00). null: not a time.
export function withOffset(v: string, zoneMinutes?: number): string | null {
  const s = v.trim();
  const local = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?$/.exec(s);
  let at: Date;
  if (local) {
    const [, y, mo, d, h, mi, sec] = local.map(Number);
    at = new Date(y ?? 0, (mo ?? 1) - 1, d, h, mi, sec || 0);
    // Not a day that exists (2026-02-30), or an hour the clock skips.
    if (at.getMonth() !== (mo ?? 1) - 1 || at.getDate() !== d) return null;
  } else if (
    /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/i.test(s)
  )
    at = new Date(Date.parse(s));
  else return null;
  if (Number.isNaN(at.getTime())) return null;
  const offset = zoneMinutes ?? -at.getTimezoneOffset();
  const shifted = new Date(at.getTime() + offset * 60_000);
  const two = (n: number) => String(n).padStart(2, '0');
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return `${shifted.getUTCFullYear()}-${two(shifted.getUTCMonth() + 1)}-${two(shifted.getUTCDate())}T${two(shifted.getUTCHours())}:${two(shifted.getUTCMinutes())}:${two(shifted.getUTCSeconds())}${sign}${two(Math.floor(abs / 60))}:${two(abs % 60)}`;
}

// The words as they will be shown and kept: one line, no control or direction marks, not
// empty, and not too long. Anything else is refused, not mended: what is asked is what is shown.
// The host's question checks the same (RemindRules.invalid in android/.../RemindAsk.kt):
// JavaScript's white space trimmed, spaces inside left as they are.
export function remindText(text: string): string | null {
  const t = text.trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refused
  if (!t || /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/.test(t)) return null;
  BIDI.lastIndex = 0;
  if (BIDI.test(t)) return null;
  return t.length > PHONE_REMIND_TEXT_MAX ? null : t;
}

// A request's own name: the PC makes the reminder once however often it is sent.
export const requestId = () => {
  const hex = (n: number) =>
    Array.from({ length: n }, () =>
      Math.floor(Math.random() * 16).toString(16),
    ).join('');
  const variant = '89ab'[Math.floor(Math.random() * 4)];
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
};

// One at a time.
let asking = false;

export async function remindFrom(
  surface: string,
  text: string,
  at: string,
  now = Date.now(),
): Promise<void> {
  if (asking) return;
  const words = remindText(text);
  const when = withOffset(at);
  if (!words) return tellMe('リマインダーの本文が不正です');
  if (!when) return tellMe('リマインダーの日時を解析できません');
  if (Date.parse(when) <= now) return tellMe(PAST);
  asking = true;
  try {
    const answer = await apps.confirmRemind(words, when);
    if (answer === 'limit')
      return tellMe('確認ダイアログの表示回数の制限中です（10 秒に 1 回）');
    if (answer === 'invalid')
      return tellMe('リマインダーの本文または日時が不正です（端末側の検査）');
    if (answer !== 'yes') return;
    const door = currentDoor();
    if (!door) return tellMe('未接続です');
    const ask = { requestId: requestId(), text: words, at: when, surface };
    let made = await door.remind(ask);
    // It may have got there: the same request once more, which the PC makes only once.
    if (made === 'lost') {
      await pause(1_000);
      made = await door.remind(ask);
    }
    if (made === 'removed') return forgetLink(door);
    if (typeof made === 'object') return tellMe('リマインダーを追加しました');
    tellMe(
      made === 'lost'
        ? `${lostWords()}。登録されたかは不明です`
        : REFUSED[made],
    );
  } finally {
    asking = false;
  }
}

const PAST = '過去の日時は指定できません';
const REFUSED = {
  past: `${PAST}（HTTP 409 past）`,
  limit: '1 日の登録数の上限に達しました（HTTP 429 limit）',
  keeper: 'リマインダーの保存に失敗しました（HTTP 503 keeper）',
  invalid: 'リマインダーを拒否されました（HTTP 400）',
  none: 'PC 側でリマインダー機能が無効です（HTTP 404）',
  starting: 'PC が起動処理中です（HTTP 503 starting）',
} as const;
