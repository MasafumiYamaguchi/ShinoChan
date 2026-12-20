import {
  COST_REQUEST_ID,
  type CostAnswer,
  readCostAnswer,
} from '../door/client.js';
import { hasModule, nativeModule } from './host.js';

// The press of 「今日は続ける」 is the host's (android/.../Modules.kt CostModule, Sends.kt
// SendDoor.continueToday): the PC takes the press only with the confirm mark on it, and only
// the host's own door sets that mark. The page says which press (a requestId it made, the
// same one for every try of one press) and gets the PC's status and body back; it never sets
// the mark, and a mini-app has no way here (docs/connection.md, 「費用と暴走止め」).

type CostModule = {
  press(requestId: string, done: (code: number, body: string) => void): void;
};
const costModule = () => nativeModule<CostModule>('ShinoCost');

export const costHost = {
  // This phone can press it: the PC is told so (can.cost).
  get available() {
    return hasModule('ShinoCost');
  },
  // 'unsupported': no host, or one without the module (Lynx Explorer, the web shots).
  // 'invalid': not a UUID.
  press(requestId: string): Promise<CostAnswer | 'unsupported' | 'invalid'> {
    if (!COST_REQUEST_ID.test(requestId)) return Promise.resolve('invalid');
    const m = costModule();
    if (!m) return Promise.resolve('unsupported');
    return new Promise((resolve) =>
      m.press(requestId, (code, body) =>
        resolve(readCostAnswer(Number(code), String(body ?? ''))),
      ),
    );
  },
};
