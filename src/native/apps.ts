import type { Failure } from '../door/client.js';
import { hasModule, listen, nativeModule } from './host.js';

// Mini-apps in the Android host (android/.../AppHost.kt): a closed WebView over the page,
// one at a time. The page only says which to open: the host fetches the app and its saved
// values from the PC itself, so they never pass through the page, and the WebView never
// sees the token (docs/connection.md, 「道具」).

// 'ok'           it is open
// 'unknown'      the PC does not have it (any more)
// 'none'         the PC has no apps, or her memory is off ('no-memory')
// 'old-webview'  the phone's WebView is older than the apps are tried on
// 'lost'         no answer
// 'unsupported'  no host, or a host without apps
// 'cancelled'    the page gave up on it before it came (cancelOpen): nothing shown
// 'blocked'      a trust screen is up (android/.../TrustHost.kt): no app opens over it
export type OpenResult =
  | 'ok'
  | 'unknown'
  | 'none'
  | 'no-memory'
  | 'removed'
  | 'lost'
  | 'old-webview'
  | 'cancelled'
  | 'blocked'
  | 'unsupported';
// The phone's own question before a reminder is made from a surface: 'yes' only when
// 「入れる」 was pressed. 'limit': asked too often; 'invalid': words or time it will not show.
export type RemindConfirm = 'yes' | 'no' | 'limit' | 'invalid' | 'unsupported';
// An app asked for its words to be sent to her (after a touch on it, within the host's
// limits). req is answered once with answerSend.
export type AppSendAsk = {
  req: number;
  appId: string;
  name: string;
  version: number;
  text: string;
  data: unknown;
};
export type SendResult = 'ok' | 'busy' | 'sleeping' | 'invalid' | 'lost';

type AppsModule = {
  can(): boolean;
  open(id: string, theme: string, done: (result: string) => void): void;
  confirmRemind(text: string, at: string, done: (answer: string) => void): void;
  answerSend(req: number, result: string): void;
  cancelOpen?(): void;
};
const appsModule = () => nativeModule<AppsModule>('ShinoApps');

const OPEN = new Set([
  'ok',
  'unknown',
  'none',
  'no-memory',
  'removed',
  'lost',
  'old-webview',
  'cancelled',
  'blocked',
]);
const CONFIRM = new Set(['yes', 'no', 'limit', 'invalid']);

// The host's 'lost' may say what it was (AppDoor.kt, Got.No.detail): "http:<status>[:<error>]",
// "shape:<status>" or "net:<exception>".
let openLost: Failure | null = null;
export const openFailure = () => openLost;
export function readLost(detail: string): Failure | null {
  const [kind, a = '', ...rest] = detail.split(':');
  const status = Number(a);
  if (kind === 'http' && status > 0)
    return { kind: 'http', status, error: rest.join(':') || null };
  if (kind === 'shape' && status > 0) return { kind: 'shape', status };
  if (kind === 'net') return { kind: 'net', what: [a, ...rest].join(':') };
  return null;
}
const openResult = (r: unknown): OpenResult => {
  const s = String(r);
  if (OPEN.has(s)) {
    if (s === 'lost') openLost = null;
    return s as OpenResult;
  }
  openLost = s.startsWith('lost:') ? readLost(s.slice(5)) : null;
  return 'lost';
};

export const apps = {
  get available() {
    return hasModule('ShinoApps');
  },
  // This phone can open apps: the host has them, and its WebView is new enough.
  canOpen(): boolean {
    return appsModule()?.can() === true;
  },
  // The phone can ask before a reminder is made.
  canConfirm(): boolean {
    return hasModule('ShinoApps');
  },
  // theme: the page's ('light' or 'dark'), for the app's colours.
  open(id: string, theme: string): Promise<OpenResult> {
    const m = appsModule();
    return m
      ? new Promise((resolve) =>
          m.open(id, theme, (r) => resolve(openResult(r))),
        )
      : Promise.resolve('unsupported');
  },
  // The app asked for is no longer wanted: if it comes, it is not shown.
  cancelOpen() {
    appsModule()?.cancelOpen?.();
  },
  // at: with its offset. The host shows the words and the time as they are.
  confirmRemind(text: string, at: string): Promise<RemindConfirm> {
    const m = appsModule();
    return m
      ? new Promise((resolve) =>
          m.confirmRemind(text, at, (a) =>
            resolve(CONFIRM.has(String(a)) ? (a as RemindConfirm) : 'no'),
          ),
        )
      : Promise.resolve('unsupported');
  },
  onSend(listener: (ask: AppSendAsk) => void): () => void {
    return listen('shinoAppSend', (req, appId, name, version, text, data) => {
      let parsed: unknown;
      try {
        parsed =
          typeof data === 'string' && data !== ''
            ? JSON.parse(data)
            : undefined;
      } catch {
        parsed = undefined;
      }
      listener({
        req: Number(req),
        appId: String(appId),
        name: String(name),
        version: Number(version),
        text: String(text),
        data: parsed,
      });
    });
  },
  answerSend(req: number, result: SendResult) {
    appsModule()?.answerSend(req, result);
  },
  // The app was closed: 'gone' when its WebView stopped by itself, 'flood' when it said
  // far too much.
  onClosed(listener: (why: string) => void): () => void {
    return listen('shinoAppClosed', (why) => listener(String(why)));
  },
};
