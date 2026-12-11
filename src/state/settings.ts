import { create } from 'zustand';

export type ReplyLength = 'みじかめ' | 'ふつう' | 'ながめ';

export const REPLY_LENGTHS = [
  { value: 'みじかめ', label: 'みじかめ', sub: 'ひとことで返す' },
  { value: 'ふつう', label: 'ふつう', sub: 'ほどよい長さで' },
  { value: 'ながめ', label: 'ながめ', sub: 'くわしく話す' },
] as const satisfies readonly {
  value: ReplyLength;
  label: string;
  sub: string;
}[];

type SettingsState = {
  thinking: boolean;
  notifications: boolean;
  useMemory: boolean;
  replyLength: ReplyLength;
  set: (patch: Partial<Omit<SettingsState, 'set'>>) => void;
};

export const useSettings = create<SettingsState>((set) => ({
  thinking: false,
  notifications: true,
  useMemory: true,
  replyLength: 'ふつう',
  set: (patch) => set(patch),
}));
