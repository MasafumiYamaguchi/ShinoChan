import { readUndoAnswer, UNDO_ID, type UndoAnswer } from '../door/client.js';
import { hasModule, nativeModule } from './host.js';

// The press of 「取り消す」 / 「戻す」 is the host's (android/.../Modules.kt UndoModule, Sends.kt
// SendDoor.undo): the PC takes the press only with the confirm mark on it, and only the
// host's own door sets that mark. The page says which record and gets the PC's status and
// body back; it never sets the mark, and a mini-app has no way here (docs/connection.md,
// 「取り消し」).

type UndoModule = {
  press(id: string, done: (code: number, body: string) => void): void;
};
const undoModule = () => nativeModule<UndoModule>('ShinoUndo');

export const undoHost = {
  // This phone can press it: the PC is told so (can.undo).
  get available() {
    return hasModule('ShinoUndo');
  },
  // 'unsupported': no host, or one without the module (Lynx Explorer, the web shots).
  // 'invalid': not an id.
  press(id: string): Promise<UndoAnswer | 'unsupported' | 'invalid'> {
    if (!UNDO_ID.test(id)) return Promise.resolve('invalid');
    const m = undoModule();
    if (!m) return Promise.resolve('unsupported');
    return new Promise((resolve) =>
      m.press(id, (code, body) =>
        resolve(readUndoAnswer(Number(code), String(body ?? ''))),
      ),
    );
  },
};
