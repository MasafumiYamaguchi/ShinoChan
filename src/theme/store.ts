import { create } from 'zustand';

import { hostProps, setBars } from '../native/host.js';
import { keep } from '../native/keep.js';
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

// 'auto' follows the phone. Lynx itself does not tell a page the phone's theme: our own
// host app does (src/native/host), and elsewhere it is light.
const resolve = (mode: ThemeMode): ThemeId =>
  mode === 'auto' ? (hostProps()?.theme ?? 'light') : mode;
const KEPT = 'theme';

// The theme lives in JS (not only in CSS) because SVG colors are attributes, not CSS.
export const useTheme = create<ThemeState>((set) => ({
  mode: 'auto',
  theme: resolve('auto'),
  setMode: (mode) => {
    set({ mode, theme: resolve(mode) });
    setBars(resolve(mode));
    void keep.set(KEPT, mode);
  },
}));

// The choice of the last time, where the phone keeps one.
export async function restoreTheme() {
  const kept = await keep.get(KEPT);
  const mode = THEME_MODES.find((m) => m.value === kept)?.value;
  if (mode) useTheme.setState({ mode, theme: resolve(mode) });
  setBars(useTheme.getState().theme);
}

// The phone's own theme changed.
export function followPhone() {
  const { mode } = useTheme.getState();
  useTheme.setState({ theme: resolve(mode) });
  setBars(resolve(mode));
}

export function useColor(token: ColorToken): string {
  const theme = useTheme((s) => s.theme);
  return COLORS[theme][token];
}
