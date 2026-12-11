import { create } from 'zustand';

// MOCK: what she remembers, until the backend exists.
export type Memory = { id: string; text: string; from: string };

type MemoryState = {
  memories: Memory[];
  remove: (id: string) => void;
  clear: () => void;
};

export const useMemories = create<MemoryState>((set) => ({
  memories: [
    { id: 'k1', text: '寒いのが苦手', from: '12月9日の会話から' },
    { id: 'k2', text: '金曜はカレーの日', from: '12月5日の会話から' },
    { id: 'k3', text: '来週プレゼンがある', from: '12月10日の会話から' },
  ],
  remove: (id) =>
    set((s) => ({ memories: s.memories.filter((m) => m.id !== id) })),
  clear: () => set({ memories: [] }),
}));
