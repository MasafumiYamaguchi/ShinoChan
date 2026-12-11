import { create } from 'zustand';

import { COLORS, type ColorToken, type ThemeId } from './colors.js';

type ThemeState = {
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
};

// The theme lives in JS (not only in CSS) because SVG colors are attributes, not CSS.
export const useTheme = create<ThemeState>((set) => ({
  theme: 'light',
  setTheme: (theme) => set({ theme }),
}));

export function useColor(token: ColorToken): string {
  const theme = useTheme((s) => s.theme);
  return COLORS[theme][token];
}
