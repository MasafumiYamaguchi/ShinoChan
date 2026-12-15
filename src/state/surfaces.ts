import { create } from 'zustand';

import {
  applyMessages,
  type Origin,
  type Surface,
  setAt,
  type Write,
} from '../a2ui/model.js';

// The A2UI surfaces of this conversation's screen (docs/connection.md, 「画面の部品」).
// Only in memory: the PC keeps none of them, and the history has none.

type SurfacesState = { surfaces: Surface[] };

export const useSurfaces = create<SurfacesState>(() => ({ surfaces: [] }));

// A 'ui' event of a turn.
export function applyUi(messages: unknown, origin: Origin) {
  useSurfaces.setState((s) => {
    const surfaces = applyMessages(s.surfaces, messages, origin);
    return surfaces === s.surfaces ? s : { surfaces };
  });
}

// An input writes what is in it, at once. Nothing is sent until a button is pressed.
export function writeData(surfaceId: string, path: string[], value: unknown) {
  useSurfaces.setState((s) => ({
    surfaces: s.surfaces.map((x) =>
      x.id === surfaceId ? { ...x, data: setAt(x.data, path, value) } : x,
    ),
  }));
}

// A shino-1 button's writes, one after the other. Nothing is sent.
export function writeMany(surfaceId: string, writes: Write[]) {
  useSurfaces.setState((s) => ({
    surfaces: s.surfaces.map((x) =>
      x.id === surfaceId
        ? {
            ...x,
            data: writes.reduce((d, w) => setAt(d, w.path, w.value), x.data),
          }
        : x,
    ),
  }));
}

// Takes away the surfaces of what left the screen: messages by id, or whole turns.
export function dropSurfaces(gone: { ids?: Set<string>; turns?: Set<string> }) {
  useSurfaces.setState((s) => {
    const left = s.surfaces.filter(
      (x) => !gone.ids?.has(x.anchor) && !gone.turns?.has(x.turnId),
    );
    return left.length === s.surfaces.length ? s : { surfaces: left };
  });
}

export const resetSurfaces = () => {
  typing = false;
  useSurfaces.setState({ surfaces: [] }, true);
};

// An input of a surface has the keyboard: the thread stays where it is.
let typing = false;
export const setSurfaceTyping = (on: boolean) => {
  typing = on;
};
export const surfaceTyping = () => typing;
