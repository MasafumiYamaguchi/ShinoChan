import { create } from 'zustand';

// Overlays drawn above every screen.
type UiState = {
  drawer: boolean;
  // A choice sheet or a question of the screen that is up, if any.
  sheet: 'theme' | 'forget' | 'add' | 'app' | null;
  // A word about what was just done, above the message box; it goes by itself.
  said: string | null;
  // The conversation over her room's screen is out; kept while the app is open.
  roomTalk: boolean;
  setDrawer: (open: boolean) => void;
  setSheet: (sheet: UiState['sheet']) => void;
};

export const useUi = create<UiState>((set) => ({
  drawer: false,
  sheet: null,
  said: null,
  roomTalk: true,
  setDrawer: (drawer) => set({ drawer }),
  setSheet: (sheet) => set({ sheet }),
}));

const SAID_MS = 4_000;
let quiet: ReturnType<typeof setTimeout> | undefined;
export function tellMe(said: string) {
  clearTimeout(quiet);
  useUi.setState({ said });
  quiet = setTimeout(() => useUi.setState({ said: null }), SAID_MS);
}
