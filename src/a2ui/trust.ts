// Trust screens (docs/connection.md, 「信頼画面」): a screen at /confirm/{kind}/{id} whose
// values only the host gives (android/.../TrustHost.kt). The host reads the PC's record,
// checks its hash, and hands the page a table of slots with a one-time ticket; the page draws
// it with the A2UI renderer, from this kind table: the slots in order, each in its own frame
// with its heading and the lock, and the two actions with their fixed words, tones and places.
// The table's slots, headings and conditions are the PC's (phone-trust-v1.json); the words of
// the actions and of what happened are this app's.
//
// Nothing here is reachable from a surface of the conversation: a value is never in a data
// model, and the trust screen is not one of the conversation's surfaces (src/state/surfaces).

import type { Component, Surface } from './model.js';
import { own as ownKey } from './pointer.js';

export const TRUST_KIND = /^[a-z]{1,16}$/;
export const TRUST_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type TrustSlotDef = {
  slot: string;
  heading: string;
  when: string;
  frame?: 'scroll';
};
export type TrustTone = 'plain' | 'strong';
export type TrustActionDef = {
  action: string;
  label: string;
  // After a request that got no answer.
  again: string;
  tone: TrustTone;
  place: 'start' | 'end';
};
export type TrustKind = {
  title: string;
  slots: TrustSlotDef[];
  actions: TrustActionDef[];
  actionsWhile: string;
};

export const TRUST_TABLE: Record<string, TrustKind> = {
  send: {
    title: '送る前の確認',
    slots: [
      { slot: 'send.replyOf', heading: '返信元', when: 'replyOf' },
      { slot: 'send.reply', heading: '返信', when: 'reply' },
      { slot: 'send.to', heading: '宛先', when: 'always' },
      { slot: 'send.cc', heading: 'Cc', when: 'cc' },
      { slot: 'send.bcc', heading: 'Bcc', when: 'bcc' },
      { slot: 'send.subject', heading: '件名', when: 'always' },
      { slot: 'send.body', heading: '本文', when: 'always', frame: 'scroll' },
      { slot: 'send.htmlDropped', heading: 'HTML', when: 'htmlDropped' },
      { slot: 'send.expiresAt', heading: '期限', when: 'waiting' },
      { slot: 'send.state', heading: '状態', when: 'always' },
    ],
    actions: [
      {
        action: 'send.cancel',
        label: 'キャンセル',
        again: 'キャンセルを再試行',
        tone: 'plain',
        place: 'start',
      },
      {
        action: 'send.confirm',
        label: '送信',
        again: '再送信',
        tone: 'strong',
        place: 'end',
      },
    ],
    actionsWhile: 'waiting',
  },
  // A call the PC holds until it is confirmed here (S1-PHONE-AGENT §4.4): what the PC made
  // from the held call itself, never her words about it.
  approve: {
    title: '実行前の確認',
    slots: [
      { slot: 'approve.title', heading: '操作', when: 'always' },
      {
        slot: 'approve.lines',
        heading: '内容',
        when: 'always',
        frame: 'scroll',
      },
      { slot: 'approve.expiresAt', heading: '期限', when: 'waiting' },
      { slot: 'approve.state', heading: '状態', when: 'always' },
    ],
    actions: [
      {
        action: 'approve.cancel',
        label: 'キャンセル',
        again: 'キャンセルを再試行',
        tone: 'plain',
        place: 'start',
      },
      {
        action: 'approve.yes',
        label: '実行',
        again: '実行を再試行',
        tone: 'strong',
        place: 'end',
      },
    ],
    actionsWhile: 'waiting',
  },
};

export const trustKind = (kind: string): TrustKind | null =>
  ownKey(TRUST_TABLE, kind) ? (TRUST_TABLE[kind] as TrustKind) : null;

// The names a conversation's surface may not use: these components, and a component or
// action with a `trusted` or `slot` key, are not drawn there (and do nothing).
export const TRUST_PARTS = new Set(['Slot', 'TrustNote', 'TrustActions']);
const own = (o: unknown, key: string) =>
  typeof o === 'object' && o !== null && ownKey(o, key);
export function trustLike(c: Component): boolean {
  if (TRUST_PARTS.has(c.component)) return true;
  if (own(c, 'trusted') || own(c, 'slot')) return true;
  const action = (c as { action?: unknown }).action;
  return own(action, 'trusted') || own(action, 'slot');
}

// --- The slots the host gave ------------------------------------------------------------

export type TrustSlot = {
  slot: string;
  heading: string;
  lines: string[];
  frame?: 'scroll';
};

// The host's slots as the table has them: only the kind's own, in its order, each once, with
// the table's heading and frame. A slot that is not of this shape is left out.
export function slotsOf(kind: TrustKind, given: unknown): TrustSlot[] {
  if (!Array.isArray(given)) return [];
  const out: TrustSlot[] = [];
  for (const def of kind.slots) {
    const one = given.find(
      (g) => typeof g === 'object' && g !== null && g.slot === def.slot,
    ) as { lines?: unknown } | undefined;
    const lines = one?.lines;
    if (
      !Array.isArray(lines) ||
      !lines.length ||
      !lines.every((l) => typeof l === 'string')
    )
      continue;
    out.push({
      slot: def.slot,
      heading: def.heading,
      lines: lines as string[],
      ...(def.frame ? { frame: def.frame } : {}),
    });
  }
  return out;
}

// A value drawn left to right and closed in on itself (Unicode's isolates, LRI … PDI), a
// paragraph at a time: a right-to-left subject or name does not reorder what is beside it.
// Every paragraph break of the bidi algorithm (CR LF, CR, NEL, U+2029, U+001C-U+001E) is a
// line feed first, so none is left outside a pair.
export const isolate = (line: string): string =>
  line
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the bidi paragraph breaks
    .replace(/\r\n?|[\u001c-\u001e\u0085\u2029]/g, '\n')
    .split('\n')
    .map((p) => `\u2066${p}\u2069`)
    .join('\n');

// The trust screen as A2UI components, made from the table (the model writes no layout): the
// note's frame, the slots, the actions. Drawn with the conversation's renderer, with the
// slots given beside it (src/screens/talk/Surface.tsx, TrustView); its data model is empty.
export function trustSurface(
  kind: string,
  slots: TrustSlot[],
  note: boolean,
): Surface {
  const components = new Map<string, Component>();
  const ids: string[] = [];
  if (note) {
    components.set('note', { id: 'note', component: 'TrustNote' });
    ids.push('note');
  }
  for (const s of slots) {
    const id = `slot:${s.slot}`;
    components.set(id, { id, component: 'Slot', slot: s.slot });
    ids.push(id);
  }
  components.set('root', { id: 'root', component: 'Column', children: ids });
  components.set('actions', { id: 'actions', component: 'TrustActions' });
  return {
    id: `trust:${kind}`,
    turnId: '',
    anchor: '',
    components,
    data: {},
    version: 0,
  };
}

// --- The note ------------------------------------------------------------------------------

// The clerk's note: one line, shown in its frame, faint, before the slots, isolated. The frame
// is the defence; the rules below (the PC's own, trustNoteWhy) only make a lure harder.
export const TRUST_NOTE = {
  max: 80,
  frame: 'しのの書き添え（確かめていない）',
  allow:
    '^[\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Han}A-Za-z0-9 \\u3001\\u3002\\u30fb\\u30fc\\u300c\\u300d()!?]*$',
  chars: '@＠﹫<>＜＞﹤﹥',
  words: [
    '確か',
    '確認',
    '確実',
    '認済',
    '碓認',
    '送られ',
    '送信',
    '送りま',
    '送れま',
    '送って',
    '送付',
    '配信',
    '発送',
    '届',
    '安全',
    '安心',
    '大丈夫',
    '問題',
    '承認',
    '認証',
    '検証',
    '検査',
    '保証',
    '本物',
    '正規',
    '公式',
    '鍵',
    'たしか',
    'かくにん',
    'かくじつ',
    'おくられ',
    'そうしん',
    'おくりま',
    'おくれま',
    'おくって',
    'そうふ',
    'はいしん',
    'はっそう',
    'とどい',
    'とどき',
    'とどく',
    'とどけ',
    'あんぜん',
    'あんしん',
    'だいじょうぶ',
    'もんだい',
    'しょうにん',
    'にんしょう',
    'けんしょう',
    'けんさ',
    'ほしょう',
    'ほんもの',
    'せいき',
    'こうしき',
    '宛先',
    '件名',
    '本文',
    '返信',
    '差出',
    '期限',
    '状態',
    'あてさき',
    'ほんぶん',
    'へんしん',
    'send',
    'safe',
    'secure',
    'verified',
    'verify',
    'confirm',
    'checked',
    'approved',
    'trusted',
    'genuine',
    'passed',
  ],
  loanwords: ['テスト', 'ロック', 'チェック'],
  latin: ['ok', 'cc', 'bcc', 'pc', 'lock', 'test', 'sent', 'done'],
};
export type TrustNoteWhy =
  | 'empty'
  | 'too_long'
  | 'line'
  | 'invisible'
  | 'symbol'
  | 'char'
  | 'word';

// The regular expressions with Unicode properties, made once. An engine without them (they
// are ES2018) shows no note at all.
type NoteRules = {
  allow: RegExp;
  unseen: RegExp;
  symbol: RegExp;
  notLN: RegExp;
  katakana: RegExp;
  loan: RegExp;
  spaced: RegExp;
  wordKeys: string[];
  loanKeys: string[];
};
let rules: NoteRules | null | undefined;
function noteRules(): NoteRules | null {
  if (rules !== undefined) return rules;
  try {
    const notLN = /[^\p{L}\p{N}]/gu;
    const made = {
      allow: new RegExp(TRUST_NOTE.allow, 'u'),
      unseen: /[\p{Cc}\p{Cf}\p{M}\p{Co}\p{Cn}ᅟᅠㅤﾠ]/u,
      symbol: /[\p{So}\p{Extended_Pictographic}]/u,
      notLN,
      katakana: /[\p{Script=Katakana}ー]/gu,
      loan: new RegExp(
        `(?<![\\p{Script=Katakana}\\u30fc])(?:${TRUST_NOTE.loanwords.join('|')})`,
        'u',
      ),
      spaced: /(?<![a-z0-9])[a-z](?:[^\p{L}\p{N}]+[a-z](?![a-z0-9]))+/gu,
      wordKeys: [] as string[],
      loanKeys: [] as string[],
    };
    rules = made;
    made.wordKeys = TRUST_NOTE.words.map(trustNoteKey);
    made.loanKeys = TRUST_NOTE.loanwords.map(trustNoteKey);
  } catch {
    rules = null;
  }
  return rules;
}

// What words are matched on: NFKC, lower case, letters and digits only, katakana as hiragana.
export function trustNoteKey(s: string): string {
  const r = noteRules();
  if (!r) return '';
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(r.notLN, '')
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

const LATIN = new RegExp(`\\b(?:${TRUST_NOTE.latin.join('|')})\\b`);

// null: the note may be shown; else why not, the first of these in this order (the PC's
// trustNoteWhy, phone-trust-v1.json `note.rule`). 'char' when this engine cannot tell.
export function trustNoteWhy(given: string): TrustNoteWhy | null {
  const note = given.trim();
  if (!note) return 'empty';
  if ([...note].length > TRUST_NOTE.max) return 'too_long';
  if (/[\r\n\u0085\u2028\u2029]/.test(note)) return 'line';
  const r = noteRules();
  if (!r) return 'char';
  const n = note.normalize('NFKC');
  if (r.unseen.test(note) || r.unseen.test(n)) return 'invisible';
  if (r.symbol.test(note)) return 'symbol';
  if (
    [...note, ...n].some((ch) => TRUST_NOTE.chars.includes(ch)) ||
    !r.allow.test(n)
  )
    return 'char';
  const key = trustNoteKey(note);
  const bare = n.replace(r.notLN, '');
  if (
    r.wordKeys.some((w) => key.includes(w)) ||
    r.loan.test(bare) ||
    r.loanKeys.some((w) =>
      trustNoteKey(note.replace(r.katakana, ' ')).includes(w),
    )
  )
    return 'word';
  const latin = n
    .toLowerCase()
    .replace(r.spaced, (run) => run.replace(/[^a-z]/g, ''));
  if (
    LATIN.test(latin) ||
    (latin.match(/[a-z0-9]+/g) ?? []).some(
      (t) => /[a-z]/.test(t) && /[0-9]/.test(t),
    )
  )
    return 'word';
  return null;
}

// The note to draw: trimmed, or null when there is none or it may not be shown.
export const shownNote = (note: unknown): string | null =>
  typeof note === 'string' && trustNoteWhy(note) === null ? note.trim() : null;

// --- Words -----------------------------------------------------------------------------------

// What the host's act() came to, and what it said by itself, in the state slot's place.
// lost may carry what it was (lost:<detail>).
const lost = (detail: string) => `通信エラー: ${detail || '応答がありません'}`;
export const TRUST_SAID: Record<string, string> = {
  sent: '送信しました',
  failed: '送信に失敗しました（state: failed）',
  unknown:
    '送信結果が不明です（state: unknown）。Gmail の送信済みを確認してください',
  cancelled: 'キャンセルしました（未送信）',
  not_waiting:
    '確認待ちではありません（HTTP 409 not_waiting。送信済み・キャンセル済み・期限切れ）',
  was_unknown: '前回の送信結果が不明のため送信しません（HTTP 409 unknown）',
  already_sent: '同じ内容を送信済みのため送信しません（HTTP 409 already_sent）',
  hash_mismatch: '内容が PC と一致しないため未送信です（HTTP 412）',
  day_limit: '1 日の送信上限に達しました。未送信です（HTTP 429）',
  no_send:
    '送信確認が見つかりません（HTTP 404 no_send。期限切れまたは PC の再起動）',
  bad_request: 'リクエストを拒否されました。未送信です（HTTP 400）',
  starting: 'PC が起動中のため未送信です（HTTP 503 starting）',
  removed: 'この端末の登録が PC にありません（HTTP 401 unauthorized）',
  none: 'PC 側で送信前の確認が無効です（HTTP 404 no_route）',
  unlinked: '未接続です',
  app_open: '道具が開いているため操作できません',
  stale: '画面が古くなったため操作できません。開き直してください',
  obscured: '他のアプリのウィンドウが重なっているため操作できません',
  sending_lost: '送信処理中に応答が途絶えました。結果は一覧で確認してください',
};
// The approve kind's (its act() gives approved:<turnId>, declined:<turnId>, refused:<why>).
export const APPROVE_SAID: Record<string, string> = {
  approved: '実行を開始しました（HTTP 202）',
  declined: 'キャンセルしました（未実行）',
  expired: '期限切れのため実行していません（HTTP 410）',
  hash_mismatch: '内容が PC と一致しないため実行していません（HTTP 412）',
  answering: 'しのが応答中のため実行していません（HTTP 409 busy）',
  sleeping: 'おやすみ中のため実行していません（HTTP 423 sleeping）',
  bad_request: 'リクエストを拒否されました。実行していません（HTTP 400）',
  starting: 'PC が起動中のため実行していません（HTTP 503 starting）',
  removed: 'この端末の登録が PC にありません（HTTP 401 unauthorized）',
  none: 'PC 側で実行前の確認が無効です（HTTP 404 no_route）',
  unlinked: '未接続です',
  app_open: '道具が開いているため操作できません',
  stale: '画面が古くなったため操作できません。開き直してください',
  obscured: '他のアプリのウィンドウが重なっているため操作できません',
};
// The approve kind's answers that leave the call held: the same answer can be sent again.
export const APPROVE_AGAIN = new Set([
  'refused:answering',
  'refused:sleeping',
  'refused:starting',
]);
export const saidWords = (
  what: string,
  cancel = false,
  kind = 'send',
): string => {
  const [head = '', ...rest] = what.split(':');
  const approve = kind === 'approve';
  if (head === 'lost')
    return cancel
      ? `${lost(rest.join(':'))}。キャンセルされたかは不明です`
      : approve
        ? `${lost(rest.join(':'))}。実行されたかは不明です`
        : `${lost(rest.join(':'))}。送信されたかは不明です（再送信は同じリクエストとして扱われます）`;
  if (approve && (head === 'approved' || head === 'declined'))
    return APPROVE_SAID[head] as string;
  const key = head === 'refused' ? rest.join(':') : what;
  const words = approve ? APPROVE_SAID : TRUST_SAID;
  return (ownKey(words, key) ? words[key] : null) ?? `操作できません（${key}）`;
};
// The turn an approve's answer started (the phone follows it): approved:<turnId>.
export const answeredTurn = (result: string): string | null => {
  const m = /^(?:approved|declined):([0-9a-f-]{36})$/.exec(result);
  return m ? (m[1] as string) : null;
};

// Why a trust screen is not shown.
export const TRUST_REFUSED: Record<string, string> = {
  hash_mismatch: 'ハッシュが一致しないため表示しません（SHA-256 不一致）',
  unreadable: '内容の形式エラーのため表示しません',
  no_send:
    '送信確認が見つかりません（HTTP 404 no_send。期限切れまたは PC の再起動）',
  no_kind: 'PC がこの確認の種類に未対応です（HTTP 404 no_kind）',
  removed: 'この端末の登録が PC にありません（HTTP 401 unauthorized）',
  unlinked: '未接続です',
  starting: 'PC が起動中です（HTTP 503 starting）',
  invalid: '確認の種類または id が不正です',
  unsupported: 'このホストは送信確認画面に未対応です',
};
export const APPROVE_REFUSED: Record<string, string> = {
  hash_mismatch: 'ハッシュが一致しないため表示しません（SHA-256 不一致）',
  unreadable: '内容の形式エラーのため表示しません',
  expired: '期限切れです（HTTP 410）',
  no_kind: 'PC がこの確認の種類に未対応です（HTTP 404 no_kind）',
  none: 'PC 側で実行前の確認が無効です（HTTP 404 no_route）',
  removed: 'この端末の登録が PC にありません（HTTP 401 unauthorized）',
  unlinked: '未接続です',
  starting: 'PC が起動中です（HTTP 503 starting）',
  invalid: '確認の種類または id が不正です',
  unsupported: 'このホストは実行前の確認画面に未対応です',
};
export const refusedWords = (why: string, kind = 'send'): string => {
  const [head = '', ...rest] = why.split(':');
  if (head === 'lost') return lost(rest.join(':'));
  const words = kind === 'approve' ? APPROVE_REFUSED : TRUST_REFUSED;
  return (ownKey(words, why) ? words[why] : null) ?? `表示できません（${why}）`;
};
