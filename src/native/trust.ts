import { hasModule, listen, nativeModule } from './host.js';

// The host's side of a trust screen (android/.../TrustHost.kt, docs/connection.md 「信頼画面」).
// The page says which screen it shows; the host reads the values from the PC itself, checks
// them, and sends them here with a one-time ticket (shinoTrust). The page can only act with
// that ticket: the host sends, with the send's own requestId, after its own checks.

type TrustModule = {
  open(kind: string, id: string): string;
  drawn(ticket: string): void;
  act(ticket: string, action: string, done: (result: string) => void): void;
  close(kind: string, id: string): void;
  listen(on: boolean): void;
  pending(): string | null;
  // The kinds the host draws ("approve,send"); a host older than the approve kind has none.
  kinds?(): string;
};
const trustModule = () => nativeModule<TrustModule>('ShinoTrust');

// 'opening'      the host is reading it
// 'invalid'      not a kind and an id
// 'unsupported'  no host, or a host without trust screens
export type OpenTrust = 'opening' | 'invalid' | 'unsupported';

export const trust = {
  // This phone draws trust screens: the PC is told so (can.trust).
  get available() {
    return hasModule('ShinoTrust');
  },
  // The host draws this kind of trust screen: it says so itself (ShinoTrust.kinds). A page
  // newer than its host (a JS-only update) does not claim a kind the host cannot show.
  handles(kind: string): boolean {
    const m = trustModule();
    if (!m || typeof m.kinds !== 'function') return false;
    try {
      return String(m.kinds()).split(',').includes(kind);
    } catch {
      return false;
    }
  },
  open(kind: string, id: string): OpenTrust {
    const m = trustModule();
    if (!m) return 'unsupported';
    return m.open(kind, id) === 'opening' ? 'opening' : 'invalid';
  },
  drawn(ticket: string) {
    trustModule()?.drawn(ticket);
  },
  // sent, failed, unknown, cancelled, refused:<why>, lost[:<what>], stale.
  act(ticket: string, action: string): Promise<string> {
    const m = trustModule();
    return m
      ? new Promise((resolve) =>
          m.act(ticket, action, (r) => resolve(String(r))),
        )
      : Promise.resolve('stale');
  },
  close(kind: string, id: string) {
    trustModule()?.close(kind, id);
  },
  // The page is there to open a notification's trust screen (shinoOpenTrust); before that, the
  // host keeps it (pending).
  listen(on: boolean) {
    trustModule()?.listen(on);
  },
  pending(): { kind: string; id: string } | null {
    const p = trustModule()?.pending();
    // The host's null comes over the bridge as '': nothing is waiting. Opening it anyway left
    // the page on /confirm/ with no screen, blank until the back gesture.
    if (typeof p !== 'string') return null;
    const [kind = '', id = ''] = p.split('/');
    return kind && id ? { kind, id } : null;
  },
  // The host's messages for the screen (one JSON string each).
  onMessage(listener: (message: unknown) => void): () => void {
    return listen('shinoTrust', (text) => {
      try {
        listener(JSON.parse(String(text)));
      } catch {
        // Not one of the host's.
      }
    });
  },
  onOpen(listener: (kind: string, id: string) => void): () => void {
    return listen('shinoOpenTrust', (kind, id) =>
      listener(String(kind), String(id)),
    );
  },
};
