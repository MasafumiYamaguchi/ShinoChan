import { create } from 'zustand';

import { parsePlace } from '../door/address.js';
import {
  type Can,
  type Doing,
  type Door,
  type Fetch,
  openDoor,
  type PairFailure,
  type Presence,
  type PushState,
  pair,
} from '../door/client.js';
import { apps } from '../native/apps.js';
import { costHost } from '../native/cost.js';
import { holdHost } from '../native/hold.js';
import { jobHost } from '../native/job.js';
import { keep } from '../native/keep.js';
import { notify } from '../native/notify.js';
import { roomHost } from '../native/room.js';
import { sends } from '../native/sends.js';
import { trust } from '../native/trust.js';
import { undoHost } from '../native/undo.js';

// The link to the PC she lives on: whether there is one, and how she is right now.
// In our own host app the token is kept in the phone's key store (src/native/keep); in
// Lynx Explorer it is gone when the app closes.

export type LinkPresence = Presence | { state: 'unreachable' };

type LinkState = {
  // 'opening': what was kept is being read. 'removed': there was a link, and the PC no
  // longer knows this phone.
  status: 'opening' | 'none' | 'linked' | 'removed';
  // The PC's address as typed (asked again as it was).
  place: string;
  // Counts the links of this run: a new one means another PC, or another her.
  nth: number;
  // The phone could not keep it: gone when the app closes.
  unkept: boolean;
  // She can be shown a picture.
  pictures: boolean;
  // A turn of a phone's that this app is not following.
  strayTurn: string | null;
  // Notices the PC has that this phone has not seen.
  notices: number;
  // Whether the PC can wake the phone; null: it has no notifications.
  push: PushState | null;
  // The PC's mini-apps: null when it has none (or her memory is off).
  apps: { writing: boolean } | null;
  // Her mails waiting for 「送る」 here: null when the PC says nothing of them.
  sends: { waiting: number } | null;
  // The errand she is on now.
  doing: Doing | null;
  // Her room's screen: null when the PC offers none.
  room: { working: boolean } | null;
  // Just paired: the "connected" screen is up.
  welcome: boolean;
  presence: LinkPresence;
  connect: (
    place: string,
    code: string,
    deviceName: string,
  ) => Promise<PairFailure | null>;
  closeWelcome: () => void;
};

export const READY_MS = 15_000;
export const BUSY_MS = 3_000;
export const AWAY_MS = 5_000;
const MISSED_MS = 1_000;
const HIDDEN_MS = 60 * 60_000;
// One lost request can be a change of antenna: she is "unreachable" from the second.
const MISSES = 2;

// Called on lynx: the function alone has lost its host.
const fetchLynx: Fetch = (url, init) => lynx.fetch(url, init);

let door: Door | null = null;
// The watch loop in charge; a new link (or its end) makes the older one stop.
let watch = 0;
let misses = 0;
// A turn of this phone's is going on: its own requests tell how she is.
let ownTurn = false;

const wakers = new Set<() => void>();

// Waits, but no longer than until checkNow().
export function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      wakers.delete(wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    wakers.add(wake);
  });
}

// The same for what can wait while nobody looks.
export const restFor = (ms: number) => pause(shown ? ms : HIDDEN_MS);

// Whatever is waiting to try again does so now.
export function checkNow() {
  for (const wake of [...wakers]) wake();
}

export const currentDoor = () => door;

export const useLink = create<LinkState>((set) => ({
  status: keep.available ? 'opening' : 'none',
  place: '',
  nth: 0,
  unkept: false,
  pictures: false,
  strayTurn: null,
  notices: 0,
  push: null,
  apps: null,
  sends: null,
  doing: null,
  room: null,
  welcome: false,
  presence: { state: 'ready' },

  connect: async (place, code, deviceName) => {
    const base = parsePlace(place);
    if (!base) return 'bad-place';
    const answer = await pair(fetchLynx, base, code, deviceName);
    if (typeof answer === 'string') return answer;
    const kept: Kept = { place: place.trim(), token: answer.token };
    // Kept first: the host reads it from there to tell the PC where to send notifications.
    // Without our own host app nothing is ever kept, and nobody expects it.
    const ok = !keep.available || (await keep.set(KEPT, JSON.stringify(kept)));
    open(base, kept, true);
    set({ unkept: !ok });
    return null;
  },

  closeWelcome: () => set({ welcome: false }),
}));

const KEPT = 'door';
type Kept = { place: string; token: string };

// What this phone can draw and open, as the PC is told: the shino-1 catalog always (this
// app draws it), apps where the host can open them, mails to confirm where the host has
// the confirm screen, the PC's held calls where the host says it draws their trust screen.
export const phoneCan = (): Can => ({
  ui: 'shino-1',
  // Her errands are drawn here; nothing of the host's is needed for them.
  self: 1,
  // Her room's screen is the host's to draw: only where it has the module.
  ...(roomHost.available ? { room: 1 } : {}),
  ...(apps.canOpen() ? { apps: 1 } : {}),
  ...(sends.available ? { sends: 1 } : {}),
  ...(trust.available ? { trust: 1 } : {}),
  // The PC's held calls (実行前の確認), only when the host itself says it draws them.
  ...(trust.available && trust.handles('approve') ? { approve: 1 } : {}),
  // What she did can be taken back from here: only where the host presses it itself.
  ...(undoHost.available ? { undo: 1 } : {}),
  // What needs her yes waits in 承認待ち: only where the host answers it itself.
  ...(holdHost.available ? { hold: 1 } : {}),
  // The day's runaway stop can be pressed on: the same rule, its own module.
  ...(costHost.available ? { cost: 1 } : {}),
  // A turn can wait its place while the PC is busy, and the jobs can be stopped and gone on
  // with from here: only where the host presses them itself.
  ...(jobHost.available ? { jobs: 1 } : {}),
});

function open(base: string, { place, token }: Kept, welcome: boolean) {
  door = openDoor(fetchLynx, base, token, phoneCan());
  misses = 0;
  ownTurn = false;
  useLink.setState((s) => ({
    status: 'linked',
    place,
    nth: s.nth + 1,
    unkept: false,
    pictures: false,
    strayTurn: null,
    notices: 0,
    push: null,
    apps: null,
    sends: null,
    doing: null,
    room: null,
    welcome,
    presence: { state: 'ready' },
  }));
  void keepWatch(++watch);
  // Kept before this, so the host reads the new link (when notifications are on).
  notify.register();
}

// At the start of the app: the link of the last time, if the phone kept one.
export async function restoreLink() {
  if (useLink.getState().status !== 'opening') return;
  let kept: Partial<Kept> = {};
  try {
    kept = JSON.parse((await keep.get(KEPT)) ?? '{}') as Partial<Kept>;
  } catch {
    // Unreadable is the same as not there.
  }
  if (useLink.getState().status !== 'opening') return;
  const base = kept.place ? parsePlace(kept.place) : null;
  if (base && kept.place && kept.token)
    open(base, { place: kept.place, token: kept.token }, false);
  else useLink.setState({ status: 'none' });
}

// She answered: she is there.
export function reached(presence?: Presence) {
  misses = 0;
  const now = useLink.getState().presence;
  const next = presence ?? (now.state === 'unreachable' ? READY : now);
  // Same as before: no new object, so nothing re-renders every few seconds.
  if (JSON.stringify(next) !== JSON.stringify(now))
    useLink.setState({ presence: next });
}
const READY: Presence = { state: 'ready' };

// A request got no answer. Returns how long to wait before the next try.
export function missed(): number {
  misses++;
  if (misses < MISSES) return MISSED_MS;
  if (useLink.getState().presence.state !== 'unreachable')
    useLink.setState({ presence: { state: 'unreachable' } });
  return AWAY_MS;
}

// The PC does not know this phone any more. of: the door that said so; an older one's word
// is nothing to the link there is now.
export function forgetLink(of: Door | null) {
  if (of !== door) return;
  watch++;
  door = null;
  ownTurn = false;
  // Her room's screen over the page goes with the link.
  roomHost.close();
  useLink.setState({
    status: 'removed',
    welcome: false,
    pictures: false,
    strayTurn: null,
    room: null,
  });
  void keep.remove(KEPT);
  checkNow();
}

// While on, the watch asks nothing; once off, it asks at once.
export function setOwnTurn(on: boolean) {
  ownTurn = on;
  if (!on) checkNow();
}

// The app is on the screen, or not: nobody is asked how she is while nobody looks.
let shown = true;
export function setShown(on: boolean) {
  shown = on;
  if (on) checkNow();
}
export const isShown = () => shown;

async function keepWatch(mine: number) {
  while (mine === watch) {
    if (!shown) {
      await pause(HIDDEN_MS);
      continue;
    }
    let wait = READY_MS;
    if (!ownTurn && door) {
      const answer = await door.state();
      if (mine !== watch) return;
      // A turn that began meanwhile knows better.
      if (!ownTurn) {
        if (answer === 'removed') return forgetLink(door);
        if (answer === 'lost') wait = missed();
        else {
          const { presence, pictures, activeTurnId, notices, push } = answer;
          const appsNow = answer.apps;
          const sendsNow = answer.sends;
          const doingNow = answer.doing ?? null;
          const roomNow = answer.room ?? null;
          reached(presence);
          if (push) notify.retry();
          const now = useLink.getState();
          if (
            now.pictures !== pictures ||
            now.strayTurn !== activeTurnId ||
            now.notices !== notices ||
            JSON.stringify(now.push) !== JSON.stringify(push) ||
            JSON.stringify(now.apps) !== JSON.stringify(appsNow) ||
            JSON.stringify(now.sends) !== JSON.stringify(sendsNow) ||
            JSON.stringify(now.doing) !== JSON.stringify(doingNow) ||
            JSON.stringify(now.room) !== JSON.stringify(roomNow)
          )
            useLink.setState({
              pictures,
              strayTurn: activeTurnId,
              notices,
              push,
              apps: appsNow,
              sends: sendsNow,
              doing: doingNow,
              room: roomNow,
            });
          wait =
            presence.state === 'ready'
              ? READY_MS
              : presence.state === 'busy'
                ? BUSY_MS
                : AWAY_MS;
        }
      }
    }
    await pause(wait);
  }
}

// For the tests and the dev scenes: no link, nobody watching.
export function resetLink() {
  watch++;
  door = null;
  misses = 0;
  ownTurn = false;
  shown = true;
  checkNow();
  useLink.setState(useLink.getInitialState(), true);
}
