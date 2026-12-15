import { hasModule, listen, nativeModule } from './host.js';

// Notifications of the Android host (android/.../NotifyModule.kt). The PC wakes the phone
// over FCM with a signal that carries no words; the host fetches the notice from the PC and
// shows it (docs/connection.md, 「通知」).

// 'unsupported'  no notifications in this build (no Firebase settings), or no host
// 'off'          turned off in the settings (the default)
// 'denied'       on, but the phone does not let the app show notifications
// 'on'           on: the PC knows where to send its signals (or will, once it is reached)
export type NotifyStatus = 'unsupported' | 'off' | 'denied' | 'on';
// What the PC said when it was told (PUT /v1/push): 'none' no such route (an older PC, or
// notifications off there), 'lost' no answer (tried again later), null not asked.
export type PcAnswer = 'on' | 'no_key' | 'unhealthy' | 'none' | 'lost' | null;

type NotifyModule = {
  status(done: (status: string) => void): void;
  enable(on: boolean, done: (status: string, pc: string) => void): void;
  register(): void;
  retry(): void;
  pendingOpen(): string | null;
  clearExcept(ids: string[]): void;
};
const notifyModule = () => nativeModule<NotifyModule>('ShinoNotify');

const STATUSES = new Set(['unsupported', 'off', 'denied', 'on']);
const PC = new Set(['on', 'no_key', 'unhealthy', 'none', 'lost']);
const readPc = (s: unknown): PcAnswer =>
  PC.has(String(s)) ? (s as PcAnswer) : null;
const readStatus = (s: unknown): NotifyStatus =>
  STATUSES.has(String(s)) ? (s as NotifyStatus) : 'unsupported';

export const notify = {
  get available() {
    return hasModule('ShinoNotify');
  },
  status(): Promise<NotifyStatus> {
    const m = notifyModule();
    return m
      ? new Promise((resolve) => m.status((s) => resolve(readStatus(s))))
      : Promise.resolve('unsupported');
  },
  // On: asks the phone's permission (Android 13 and later) and tells the PC where to send.
  // Off: tells the PC to send no more. Gives back what it is then.
  enable(on: boolean): Promise<{ status: NotifyStatus; pc: PcAnswer }> {
    const m = notifyModule();
    return m
      ? new Promise((resolve) =>
          m.enable(on, (s, pc) =>
            resolve({ status: readStatus(s), pc: readPc(pc) }),
          ),
        )
      : Promise.resolve({ status: 'unsupported', pc: null });
  },
  // Tells the PC of the link there is now where to send (when on). Each start and each new
  // link: a token can change, and the PC may have been set up anew.
  register() {
    notifyModule()?.register();
  },
  // A registration that did not get through is tried again (the PC answered just now).
  retry() {
    notifyModule()?.retry();
  },
  // The notice whose notification was tapped to start the app, once.
  pendingOpen(): string | null {
    // Lynx hands a null string of the host's over as ''.
    return notifyModule()?.pendingOpen() || null;
  },
  // Takes the phone's notifications away, all but these (notices still not seen).
  clearExcept(ids: string[]) {
    notifyModule()?.clearExcept(ids);
  },
  // A notice came while the app was in front: nothing was shown by the phone.
  onNotice(listener: (id: string) => void): () => void {
    return listen('shinoNotice', (id) => listener(String(id)));
  },
  // A notification was tapped while the app was running.
  onOpen(listener: (id: string) => void): () => void {
    return listen('shinoOpenNotice', (id) => listener(String(id)));
  },
};
