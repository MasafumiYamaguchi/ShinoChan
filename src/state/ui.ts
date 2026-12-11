import { create } from 'zustand';

// Overlays drawn above every screen.
type UiState = {
  drawer: boolean;
  sheet: boolean;
  // Settings' choice sheet that is up, if any.
  picker: 'length' | 'theme' | null;
  setDrawer: (open: boolean) => void;
  setSheet: (open: boolean) => void;
  setPicker: (picker: 'length' | 'theme' | null) => void;
};

export const useUi = create<UiState>((set) => ({
  drawer: false,
  sheet: false,
  picker: null,
  setDrawer: (drawer) => set({ drawer }),
  setSheet: (sheet) => set({ sheet }),
  setPicker: (picker) => set({ picker }),
}));
