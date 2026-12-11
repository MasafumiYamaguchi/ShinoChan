import { create } from 'zustand';

import { COLORS, type ColorToken, type ThemeId } from './colors.js';

export type ThemeMode = 'auto' | ThemeId;
export const THEME_LABEL: Record<ThemeMode, string> = {
  auto: '自動',
  light: 'ライト',
  dark: 'ダーク',
};

export const THEME_MODES = [
  { value: 'auto', label: THEME_LABEL.auto, sub: '端末の設定に合わせる' },
  { value: 'light', label: THEME_LABEL.light },
  { value: 'dark', label: THEME_LABEL.dark },
] as const satisfies readonly {
  value: ThemeMode;
  label: string;
  sub?: string;
}[];

type ThemeState = {
  mode: ThemeMode;
  theme: ThemeId;
  setMode: (mode: ThemeMode) => void;
};

// 'auto' should follow the system. Lynx gives JS no system color scheme yet, so it
// resolves to light until the host app passes one in (globalProps).
const resolve = (mode: ThemeMode): ThemeId =>
  mode === 'auto' ? 'light' : mode;

// The theme lives in JS (not only in CSS) because SVG colors are attributes, not CSS.
export const useTheme = create<ThemeState>((set) => ({
  mode: 'auto',
  theme: 'light',
  setMode: (mode) => set({ mode, theme: resolve(mode) }),
}));

export function useColor(token: ColorToken): string {
  const theme = useTheme((s) => s.theme);
  return COLORS[theme][token];
}
