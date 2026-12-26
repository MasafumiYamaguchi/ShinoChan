import { hasModule } from './host.js';

// Her room's screen (docs/connection.md, 「部屋を見る」). The host draws the picture, as the
// element <shino-room> that reads it from the PC itself; the rest of the screen is the
// page's (src/screens/Room.tsx). The module only says that this host has the element.
export const roomHost = {
  // This host can show it: the PC is told so (can.room).
  get available() {
    return hasModule('ShinoRoom');
  },
};

// What <shino-room> says in its `state` event. words: why it failed.
export type RoomPicture = {
  state: 'connecting' | 'live' | 'again' | 'failed';
  words?: string;
};
