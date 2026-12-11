import { create } from 'zustand';

// Overlays drawn above every screen.
type UiState = {
  drawer: boolean;
  sheet: boolean;
  setDrawer: (open: boolean) => void;
  setSheet: (open: boolean) => void;
};

export const useUi = create<UiState>((set) => ({
  drawer: false,
  sheet: false,
  setDrawer: (drawer) => set({ drawer }),
  setSheet: (sheet) => set({ sheet }),
}));
