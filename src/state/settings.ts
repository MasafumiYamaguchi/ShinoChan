import { create } from 'zustand';

export type ReplyLength = 'みじかめ' | 'ふつう' | 'ながめ';
const LENGTHS: ReplyLength[] = ['みじかめ', 'ふつう', 'ながめ'];

type SettingsState = {
  thinking: boolean;
  notifications: boolean;
  useMemory: boolean;
  replyLength: ReplyLength;
  set: (
    patch: Partial<Omit<SettingsState, 'set' | 'cycleReplyLength'>>,
  ) => void;
  cycleReplyLength: () => void;
};

export const useSettings = create<SettingsState>((set) => ({
  thinking: false,
  notifications: true,
  useMemory: true,
  replyLength: 'ふつう',
  set: (patch) => set(patch),
  cycleReplyLength: () =>
    set((s) => ({
      replyLength:
        LENGTHS[(LENGTHS.indexOf(s.replyLength) + 1) % LENGTHS.length] ??
        'ふつう',
    })),
}));
