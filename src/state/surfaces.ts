import { create } from 'zustand';

import {
  applyMessages,
  type Origin,
  type Surface,
  setAt,
  type Write,
} from '../a2ui/model.js';

// The A2UI surfaces of this conversation's screen (docs/connection.md, 「画面の部品」), and the
// cards of the mini-apps she was asked for (「道具」). Only in memory: the PC keeps none of
// them, and the history has none.

// A turn's 'app' event: an app being made or mended (its job), or one to open (its id).
export type AppCard = {
  id: string;
  turnId: string;
  anchor: string;
  op: 'new' | 'revise' | 'open';
  name: string;
  appId: string | null;
  job: string | null;
};

// A turn's 'undo' event: where its 「取り消す」 stands (what it is is in src/state/undo.ts).
export type UndoCard = {
  id: string;
  turnId: string;
  anchor: string;
  undoId: string;
};

// A turn's 'hold' event: where its 承認待ち stands (what it is is in src/state/hold.ts).
export type HoldCard = {
  id: string;
  turnId: string;
  anchor: string;
  holdId: string;
};

type SurfacesState = {
  surfaces: Surface[];
  cards: AppCard[];
  undos: UndoCard[];
  holds: HoldCard[];
};

export const useSurfaces = create<SurfacesState>(() => ({
  surfaces: [],
  cards: [],
  undos: [],
  holds: [],
}));

// So many cards at most, the oldest go first.
export const MAX_CARDS = 20;

export function addCard(card: AppCard) {
  useSurfaces.setState((s) => ({
    cards: [...s.cards.filter((c) => c.id !== card.id), card].slice(-MAX_CARDS),
  }));
}

export function addUndoCard(card: UndoCard) {
  useSurfaces.setState((s) => ({
    undos: [...s.undos.filter((c) => c.id !== card.id), card].slice(-MAX_CARDS),
  }));
}

export function addHoldCard(card: HoldCard) {
  useSurfaces.setState((s) => ({
    holds: [...s.holds.filter((c) => c.id !== card.id), card].slice(-MAX_CARDS),
  }));
}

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
  const stays = (x: { anchor: string; turnId: string }) =>
    !gone.ids?.has(x.anchor) && !gone.turns?.has(x.turnId);
  useSurfaces.setState((s) => {
    const left = s.surfaces.filter(stays);
    const cards = s.cards.filter(stays);
    const undos = s.undos.filter(stays);
    const holds = s.holds.filter(stays);
    return left.length === s.surfaces.length &&
      cards.length === s.cards.length &&
      undos.length === s.undos.length &&
      holds.length === s.holds.length
      ? s
      : { surfaces: left, cards, undos, holds };
  });
}

export const resetSurfaces = () => {
  typing = false;
  useSurfaces.setState({ surfaces: [], cards: [], undos: [], holds: [] }, true);
};

// An input of a surface has the keyboard: the thread stays where it is.
let typing = false;
export const setSurfaceTyping = (on: boolean) => {
  typing = on;
};
export const surfaceTyping = () => typing;
