import { hasModule, nativeModule } from './host.js';

// Her room's screen (docs/connection.md, 「部屋を見る」): the host draws it over the page and
// reads it from the PC itself; the page only asks for it to be opened.

type RoomModule = {
  open(theme: 'light' | 'dark'): void;
  close(): void;
};
const roomModule = () => nativeModule<RoomModule>('ShinoRoom');

export const roomHost = {
  // This host can show it: the PC is told so (can.room).
  get available() {
    return hasModule('ShinoRoom');
  },
  // Nothing happens where there is no module.
  open(theme: 'light' | 'dark') {
    roomModule()?.open(theme);
  },
  close() {
    roomModule()?.close();
  },
};
