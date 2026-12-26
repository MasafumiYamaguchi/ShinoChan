// Our own Android host (android/), seen from JS. In Lynx Explorer, the web shots and the
// tests none of it is there: hostProps() is null and every module's `available` is false.

// What the host puts in lynx.__globalProps (android/.../HostProps.kt).
export type HostProps = {
  host: 'shinochan';
  hostVersion: string;
  // What the system bars and the cutout cover, in Lynx px. The page is drawn under them.
  safeAreaTop: number;
  safeAreaBottom: number;
  // The phone's own setting.
  theme: 'light' | 'dark';
  // The desktop host (desktop/) pairs by itself: the page never asks for the 8 digits.
  pairs?: boolean;
  // The page's own size in Lynx px, where it is not the whole screen (a window on a PC).
  windowWidth?: number;
  windowHeight?: number;
};

declare module '@lynx-js/types' {
  interface GlobalProps extends Partial<HostProps> {}
}

export function hostProps(): HostProps | null {
  const props =
    typeof lynx === 'undefined'
      ? undefined
      : (lynx.__globalProps as Partial<HostProps> | undefined);
  return props?.host === 'shinochan' ? (props as HostProps) : null;
}

// NativeModules is only there on the background thread; the first frame is drawn on the
// main thread, and should show the same thing: there the host's name is enough.
export function hasModule(name: string): boolean {
  if (!hostProps()) return false;
  return typeof NativeModules === 'undefined' || !!NativeModules[name];
}

export function nativeModule<T>(name: string): T | null {
  if (!hostProps() || typeof NativeModules === 'undefined') return null;
  return (NativeModules[name] as T | undefined) ?? null;
}

export function listen(
  event: string,
  listener: (...args: unknown[]) => void,
): () => void {
  const emitter = lynx.getJSModule('GlobalEventEmitter');
  emitter.addListener(event, listener);
  return () => emitter.removeListener(event, listener);
}

// The theme or the insets changed while the app was open. (A component can also use
// ReactLynx's useGlobalProps.)
export function onHostProps(listener: (props: HostProps) => void): () => void {
  return listen('onGlobalPropsChanged', () => {
    const props = hostProps();
    if (props) listener(props);
  });
}

type HostModule = {
  listenBack(on: boolean): void;
  answerBack(id: number, handled: boolean): void;
  setBars(theme: string): void;
  // Only where hostProps().pairs.
  pair?(): void;
};
const hostModule = () => nativeModule<HostModule>('ShinoHost');

// left: the finger came in from the left edge. Known from Android 14 on; false before.
type OnBack = (left: boolean) => boolean;
const backHandlers: OnBack[] = [];
let stopBack: (() => void) | null = null;

// The phone's back gesture. The handler added last is asked first, and returns whether it
// did something; when none did, the app goes to the background. Returns how to stop.
export function onBack(handler: OnBack): () => void {
  backHandlers.push(handler);
  const host = hostModule();
  if (host && !stopBack) {
    stopBack = listen('shinoBack', (id, left) => {
      let handled = false;
      try {
        handled = [...backHandlers].reverse().some((h) => h(left === true));
      } finally {
        host.answerBack(id as number, handled);
      }
    });
    host.listenBack(true);
  }
  return () => {
    const at = backHandlers.indexOf(handler);
    if (at >= 0) backHandlers.splice(at, 1);
    if (backHandlers.length === 0 && stopBack) {
      stopBack();
      stopBack = null;
      host?.listenBack(false);
    }
  };
}

// Whether the app is on the screen, each time that changes. It is when the page starts.
export function onShown(listener: (shown: boolean) => void): () => void {
  return listen('shinoShown', (shown) => listener(shown === true));
}

// The clock and the battery are drawn over the page: 'dark' makes them light. Only needed
// when the app's theme is not the phone's.
export function setBars(theme: 'light' | 'dark') {
  hostModule()?.setBars(theme);
}

// Pairs anew, by the host (再接続 on the desktop).
export function pairByHost() {
  hostModule()?.pair?.();
}
