// The lines over her room's picture, made of the conversation's own items (Thread.tsx).
// Words are bubbles; anything bigger is one short line that goes to the conversation.

import { NOTICE_TAG, noticeText } from '../../state/notices.js';
import { NOTE, noteOf } from '../talk/Messages.js';
import type { Item } from '../talk/Thread.js';

export type Line =
  | { id: string; who: 'me' | 'shino'; kind: 'words' | 'short'; text: string }
  // The reply that is arriving: it reads its own words.
  | { id: string; who: 'shino'; kind: 'arriving' };

// So many at most; fewer while the keyboard is up.
export const LINES = 6;
export const LINES_TYPING = 2;

// The newest `max` lines, oldest first. appName: the app's name of a card.
export function linesOf(
  items: Item[],
  appName: (cardId: string) => string | undefined,
  max: number,
): Line[] {
  const lines: Line[] = [];
  const words = (id: string, who: 'me' | 'shino', text: string) =>
    lines.push({ id, who, kind: 'words', text });
  const short = (id: string, who: 'me' | 'shino', text: string) =>
    lines.push({ id, who, kind: 'short', text });
  for (const m of items) {
    switch (m.role) {
      case 'me': {
        if (m.photo) short(`${m.id}-photo`, 'me', '写真');
        if (m.text) words(m.id, 'me', m.text);
        const note = noteOf(m);
        if (note) short(`${m.id}-note`, 'me', note);
        break;
      }
      case 'shino':
        words(m.id, 'shino', m.text);
        if (m.stopped) short(`${m.id}-note`, 'shino', NOTE.stopped);
        break;
      case 'notice': {
        const tag = NOTICE_TAG[m.notice.kind];
        // A reply the screen did not see has no tag: it is one of her replies.
        if (!tag && m.notice.text !== null) words(m.id, 'shino', m.notice.text);
        else {
          const text = noticeText(m.notice);
          short(m.id, 'shino', tag ? `${tag}：${text}` : text);
        }
        break;
      }
      case 'streaming':
        lines.push({ id: m.id, who: 'shino', kind: 'arriving' });
        break;
      case 'surface':
        short(m.id, 'shino', '画面');
        break;
      case 'app':
        short(m.id, 'shino', appName(m.cardId) || '道具');
        break;
      case 'undo':
        short(m.id, 'shino', '取り消し');
        break;
      case 'hold':
        short(m.id, 'shino', '承認待ち');
        break;
      case 'jobs':
        short(m.id, 'shino', '仕事');
        break;
      case 'cost':
        short(m.id, 'shino', '費用');
        break;
      // Dates and what was taken off the screen are not said over the room.
    }
  }
  return lines.slice(-max);
}

// A long text is cut to this many lines.
export const CUT_LINES = 3;

// Whether the text takes more lines than that, by a count of its characters: a full-width
// one is 1, a half-width one 0.5. perLine: how many of width 1 a bubble's line holds.
export function isLong(text: string, perLine: number): boolean {
  let lines = 0;
  for (const paragraph of text.split('\n')) {
    let width = 0;
    for (const c of paragraph) {
      const at = c.codePointAt(0) ?? 0;
      // ASCII and Latin-1, and the half-width kana.
      width += at <= 0xff || (at >= 0xff61 && at <= 0xff9f) ? 0.5 : 1;
    }
    lines += Math.max(1, Math.ceil(width / perLine));
  }
  return lines > CUT_LINES;
}
