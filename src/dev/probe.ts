import type { LayoutChangeEvent } from '@lynx-js/types';

// Layout probe (dev builds only). Elements tagged with probe('name') are measured when the
// scene (screen + overlay) has been still for a moment: layoutchange says something moved
// (its own left/top are relative to the parent, so they are not used), then each element's
// boundingClientRect (relative to the LynxView, transforms included) is read and the
// rects are POSTed to the dev server, which writes .probe/<scene>.json. scripts/compare-layout.mjs compares those with the
// same names measured on the design system's mocks.
//
// __PROBE_URL__ is defined by rsbuild.config.ts in `rsbuild dev` only. Elsewhere
// (production build: empty string; tests: not defined) every probe() is {} and
// nothing is sent.
declare const __PROBE_URL__: string | undefined;

const URL = typeof __PROBE_URL__ === 'string' ? __PROBE_URL__ : '';
export const PROBE_ON = URL.length > 0;

type Rect = { x: number; y: number; w: number; h: number };
type Measurable = {
  invoke(options: {
    method: string;
    params?: Record<string, unknown>;
    success?(res: {
      left: number;
      top: number;
      width: number;
      height: number;
    }): void;
    fail?(res: unknown): void;
  }): { exec(): void };
};

const nodes = new Map<string, Measurable>();
let scene = '';
let timer: ReturnType<typeof setTimeout> | undefined;
let round = 0;
const SETTLE_MS = 800;

function schedule() {
  // Anything moving makes a round still waiting for answers stale.
  round++;
  if (timer) clearTimeout(timer);
  timer = setTimeout(measure, SETTLE_MS);
}

// Reads every tagged element's rect, then reports. A newer round (the scene changed or
// moved again meanwhile) makes this one's answers stale: they are dropped.
function measure() {
  if (!scene || typeof lynx.fetch !== 'function') return;
  const mine = ++round;
  const at = scene;
  const rects: Record<string, Rect> = {};
  const failed: string[] = [];
  const waiting = new Set(nodes.keys());
  let sent = false;
  const send = () => {
    if (sent || mine !== round) return;
    sent = true;
    report(at, rects, [
      ...failed,
      ...[...waiting].map((n) => `${n} (no answer)`),
    ]);
  };
  const done = (name: string) => {
    waiting.delete(name);
    if (waiting.size === 0) send();
  };
  // Some hosts never answer an invoke: report what there is after a while.
  setTimeout(send, 1500);
  if (waiting.size === 0) return send();
  for (const [name, node] of nodes) {
    try {
      node
        .invoke({
          method: 'boundingClientRect',
          params: { androidEnableTransformProps: true },
          success: (r) => {
            rects[name] = { x: r.left, y: r.top, w: r.width, h: r.height };
            done(name);
          },
          fail: (e) => {
            failed.push(`${name}: ${JSON.stringify(e)}`);
            done(name);
          },
        })
        .exec();
    } catch (e) {
      failed.push(`${name}: ${String(e)}`);
      done(name);
    }
  }
}

function report(at: string, rects: Record<string, Rect>, failed: string[]) {
  const info = typeof SystemInfo === 'object' ? SystemInfo : undefined;
  const body = JSON.stringify({
    scene: at,
    at: Date.now(),
    screen: info
      ? {
          pixelWidth: info.pixelWidth,
          pixelHeight: info.pixelHeight,
          pixelRatio: info.pixelRatio,
        }
      : null,
    rects,
    failed,
    // What the host passed in (Lynx Explorer: theme, URL query, ...): for debugging.
    globalProps: lynx.__globalProps,
  });
  try {
    lynx
      .fetch(URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      })
      .catch(() => {});
  } catch {
    // A host without fetch: nothing to report to.
  }
}

// The scene the next report belongs to, e.g. "chat" or "chat+drawer".
export function setProbeScene(next: string) {
  if (!PROBE_ON || next === scene) return;
  scene = next;
  schedule();
}

type ProbeProps = {
  bindlayoutchange?: (e: LayoutChangeEvent) => void;
  ref?: (node: unknown) => (() => void) | undefined;
};

// One props object per name, kept: a new ref function on every render would make
// ReactLynx call the old one with null and the new one with the node again.
const cache = new Map<string, ProbeProps>();

// Spread onto an element: <view {...probe('composer')} />. Only for elements without
// their own ref (this sets one, to reach the element and to forget it when it goes away).
export function probe(name: string | undefined): ProbeProps {
  if (!PROBE_ON || !name) return {};
  let props = cache.get(name);
  if (!props) {
    props = {
      bindlayoutchange: schedule,
      // Returns a cleanup (kept per element), so a second element with the same name
      // going away does not forget the one still there.
      ref: (node) => {
        if (!node) return;
        const el = node as Measurable;
        nodes.set(name, el);
        schedule();
        return () => {
          if (nodes.get(name) === el) nodes.delete(name);
          schedule();
        };
      },
    };
    cache.set(name, props);
  }
  return props;
}
