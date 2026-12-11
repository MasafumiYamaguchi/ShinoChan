import { create } from 'zustand';

import { COLORS, type ColorToken, type ThemeId } from './colors.js';

export type ThemeMode = 'auto' | ThemeId;
export const THEME_LABEL: Record<ThemeMode, string> = {
  auto: '自動',
  light: 'ライト',
  dark: 'ダーク',
};
const ORDER: ThemeMode[] = ['auto', 'light', 'dark'];

type ThemeState = {
  mode: ThemeMode;
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
  cycleMode: () => void;
};

// 'auto' should follow the system. Lynx gives JS no system color scheme yet, so it
// resolves to light until the host app passes one in (globalProps).
const resolve = (mode: ThemeMode): ThemeId =>
  mode === 'auto' ? 'light' : mode;

// The theme lives in JS (not only in CSS) because SVG colors are attributes, not CSS.
export const useTheme = create<ThemeState>((set) => ({
  mode: 'auto',
  theme: 'light',
  setTheme: (theme) => set({ mode: theme, theme }),
  cycleMode: () =>
    set((s) => {
      const mode = ORDER[(ORDER.indexOf(s.mode) + 1) % ORDER.length] ?? 'auto';
      return { mode, theme: resolve(mode) };
    }),
}));

export function useColor(token: ColorToken): string {
  const theme = useTheme((s) => s.theme);
  return COLORS[theme][token];
}
