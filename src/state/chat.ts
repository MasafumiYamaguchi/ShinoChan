import { create } from 'zustand';

// MOCK: there is no backend yet. Replies are canned text streamed a few
// characters at a time, so the UI can be built against the real shape
// (committed messages + one streaming message).

export type Message = {
  id: string;
  role: 'me' | 'shino';
  text: string;
};

export type Streaming = {
  id: string;
  // null while she is thinking (typing dots), then the text so far.
  text: string | null;
};

type ChatState = {
  messages: Message[];
  streaming: Streaming | null;
  send: (text: string) => void;
  reset: () => void;
};

// The opening conversation (the chat screen's mock shows this one).
export const SEED: Message[] = [
  { id: 'm1', role: 'me', text: 'ただいま〜。今日めちゃくちゃ寒かった' },
  {
    id: 'm2',
    role: 'shino',
    text: 'おかえりなさい。本当に冷えましたね。手袋はお持ちでしたか？ 温かいお茶を淹れますから、少し休んでくださいね。',
  },
];

const REPLIES = [
  'それはよかったです。温かいうちに召し上がってくださいね。',
  'なるほど、そうだったんですね。もう少し聞かせてもらえますか？',
  'お疲れさまでした。今日はゆっくり休みましょうね。',
];

export const THINK_MS = 900;
export const TICK_MS = 45;
const CHARS_PER_TICK = 2;

let seq = 0;
const nextId = () => `m${Date.now().toString(36)}${(seq++).toString(36)}`;
let timer: ReturnType<typeof setTimeout> | null = null;

export const useChat = create<ChatState>((set, get) => ({
  messages: SEED,
  streaming: null,

  send: (raw) => {
    const text = raw.trim();
    if (!text || get().streaming) return;
    const id = nextId();
    set((s) => ({
      messages: [...s.messages, { id: nextId(), role: 'me', text }],
      streaming: { id, text: null },
    }));
    const reply = REPLIES[seq % REPLIES.length] ?? '';
    let shown = 0;
    const tick = () => {
      shown = Math.min(reply.length, shown + CHARS_PER_TICK);
      if (shown < reply.length) {
        set({ streaming: { id, text: reply.slice(0, shown) } });
        timer = setTimeout(tick, TICK_MS);
      } else {
        timer = null;
        set((s) => ({
          messages: [...s.messages, { id, role: 'shino', text: reply }],
          streaming: null,
        }));
      }
    };
    timer = setTimeout(tick, THINK_MS);
  },

  reset: () => {
    if (timer) clearTimeout(timer);
    timer = null;
    set({ messages: [], streaming: null });
  },
}));

// MOCK conversation history for the drawer.
export const HISTORY: { section: string; titles: string[] }[] = [
  { section: '今日', titles: ['寒かった帰り道', '明日のプレゼンの準備'] },
  { section: '昨日', titles: ['カレーの隠し味', '寝る前のしりとり'] },
  { section: '12月', titles: ['年末どこ行く？'] },
];
