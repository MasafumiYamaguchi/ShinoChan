declare module '@lynx-js/types' {
  // Our hosts' own element: her room's picture (src/screens/Room.tsx).
  interface IntrinsicElements {
    'shino-room': {
      className?: string;
      // Where it stands while it has height to spare.
      align?: 'top' | 'center';
      // A new number: it connects anew.
      attempt?: number;
      bindstate?: (e: {
        detail: import('./native/room.js').RoomPicture;
      }) => void;
    };
  }
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface GlobalProps {
    /**
     * Define your global properties in this interface.
     * These types will be accessible through `lynx.__globalProps`.
     */
  }
}

// This export makes the file a module
export {};
