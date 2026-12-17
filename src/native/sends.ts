import { SEND_ID } from '../door/client.js';
import { hasModule, nativeModule } from './host.js';

// The host's own confirm screen for a mail she made ready (android/.../SendActivity.kt,
// docs/connection.md 「送る前の確認」). The page only says which mail: the screen reads it
// from the PC, checks its hash, and sends or cancels it itself. Nothing the page or a
// mini-app draws stands in for it.

type SendsModule = { open(id: string): boolean };
const sendsModule = () => nativeModule<SendsModule>('ShinoSends');

// 'opened'       the screen is coming up
// 'invalid'      not an id
// 'unsupported'  no host, or a host without the screen (Lynx Explorer, the web shots)
export type OpenSend = 'opened' | 'invalid' | 'unsupported';

export const sends = {
  // This phone can confirm mails: the PC is told so (can.sends).
  get available() {
    return hasModule('ShinoSends');
  },
  open(id: string): OpenSend {
    if (!SEND_ID.test(id)) return 'invalid';
    const m = sendsModule();
    if (!m) return 'unsupported';
    return m.open(id) === false ? 'invalid' : 'opened';
  },
};
