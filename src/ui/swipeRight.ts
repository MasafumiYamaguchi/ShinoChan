import type { TouchEvent } from '@lynx-js/types';

// A finger that goes to the right over the conversation opens the menu. Decided while it
// moves, not when it lifts.

// Far enough to be meant; also past where Lynx still calls a touch a tap (50px), so that a
// button the finger started on is not pressed as well.
const FAR = 56;
// This much more to the side than up or down.
const FLAT = 1.7;
// By then it has begun to move; a finger that rested first is selecting words.
const REST_MS = 350;
const STIR = 10;

// A thing that moves sideways itself (a slider, a row of cards) was touched: the touch is
// its own. It hears the touch first; what is around it hears the same one just after.
let taken = false;
export const ownSwipe = {
  bindtouchstart: () => {
    taken = true;
  },
};

type Point = { x: number; y: number };
const at = (e: TouchEvent): Point | null => {
  const one = e.touches?.length === 1 ? e.touches[0] : undefined;
  return one ? { x: one.pageX, y: one.pageY } : null;
};

export function swipeRight(onSwipe: () => void) {
  let from: (Point & { at: number; stirred: boolean }) | null = null;
  const drop = () => {
    from = null;
  };
  return {
    bindtouchstart: (e: TouchEvent) => {
      const p = at(e);
      from = p && !taken ? { ...p, at: Date.now(), stirred: false } : null;
      taken = false;
    },
    bindtouchmove: (e: TouchEvent) => {
      if (!from) return;
      const p = at(e);
      if (!p) return drop();
      const dx = p.x - from.x;
      const dy = Math.abs(p.y - from.y);
      if (!from.stirred) {
        if (Math.max(Math.abs(dx), dy) < STIR) return;
        // Up, down or to the left: the list's, for as long as this finger is down.
        if (Date.now() - from.at > REST_MS || dx < dy) return drop();
        from.stirred = true;
      }
      if (dx < FAR) return;
      drop();
      if (dx > dy * FLAT) onSwipe();
    },
    bindtouchend: drop,
    bindtouchcancel: drop,
  };
}
