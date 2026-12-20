import {
  HOLD_HASH,
  HOLD_ID,
  type HoldAnswer,
  type HoldBatchAnswer,
  readHoldAnswer,
  readHoldBatch,
} from '../door/client.js';
import { hasModule, nativeModule } from './host.js';

// The answers of 承認待ち (「承認」「やめる」「N 件をすべて承認」) are the host's (android/.../
// Modules.kt HoldModule, Sends.kt SendDoor.hold / holdBatch): the PC takes an answer only with
// the confirm mark on it, and only the host's own door sets that mark. The page says which
// one and the hash it computed from what it shows, and gets the PC's status and body back; it
// never sets the mark, and a mini-app has no way here (docs/connection.md, 「承認待ち」).

type HoldModule = {
  answer(
    id: string,
    answer: string,
    hash: string,
    done: (code: number, body: string) => void,
  ): void;
  batch(
    answer: string,
    items: string,
    done: (code: number, body: string) => void,
  ): void;
};
const holdModule = () => nativeModule<HoldModule>('ShinoHold');

export type HoldAsk = 'yes' | 'no';
export type HoldItem = { id: string; hash: string };

export const holdHost = {
  // This phone can answer: the PC is told so (can.hold).
  get available() {
    return hasModule('ShinoHold');
  },
  // 'unsupported': no host, or one without the module (Lynx Explorer, the web shots).
  // 'invalid': not an id or not a hash.
  answer(
    item: HoldItem,
    answer: HoldAsk,
  ): Promise<HoldAnswer | 'unsupported' | 'invalid'> {
    if (!HOLD_ID.test(item.id) || !HOLD_HASH.test(item.hash))
      return Promise.resolve('invalid');
    const m = holdModule();
    if (!m) return Promise.resolve('unsupported');
    return new Promise((resolve) =>
      m.answer(item.id, answer, item.hash, (code, body) =>
        resolve(readHoldAnswer(Number(code), String(body ?? ''))),
      ),
    );
  },
  batch(
    items: HoldItem[],
    answer: HoldAsk,
  ): Promise<HoldBatchAnswer | 'unsupported' | 'invalid'> {
    if (
      !items.length ||
      items.length > 100 ||
      items.some((i) => !HOLD_ID.test(i.id) || !HOLD_HASH.test(i.hash))
    )
      return Promise.resolve('invalid');
    const m = holdModule();
    if (!m) return Promise.resolve('unsupported');
    return new Promise((resolve) =>
      m.batch(answer, JSON.stringify(items), (code, body) =>
        resolve(readHoldBatch(Number(code), String(body ?? ''))),
      ),
    );
  },
};
