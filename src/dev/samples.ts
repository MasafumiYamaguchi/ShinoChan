import { type Message, type Mine, useChat } from '../state/chat.js';
import { useLink } from '../state/link.js';

// The states of the conversation as still pictures, with no PC behind them: for the
// layout comparison, the screenshots and the tests. Names are the part after "chat+" or
// the whole name of a start scene (src/dev/startScene.ts).

const AT = Date.now();
const me = (n: number, text: string, more: Partial<Mine> = {}): Message => ({
  id: `me${n}`,
  role: 'me',
  text,
  at: AT,
  turnId: `t${n}`,
  read: true,
  note: null,
  ...more,
});
const her = (n: number, text: string, stopped = false): Message => ({
  id: `her${n}`,
  role: 'shino',
  text,
  at: AT,
  turnId: `t${n}`,
  stopped,
});

// The design's chat.
const ASKED = me(0, 'ただいま〜。今日めちゃくちゃ寒かった');
const ANSWERED = her(
  0,
  'おかえりなさい。本当に冷えましたね。手袋はお持ちでしたか？ 温かいお茶を淹れますから、少し休んでくださいね。',
);
export const SAMPLE_CHAT: Message[] = [ASKED, ANSWERED];

const chat = (
  messages: Message[],
  more: Partial<ReturnType<typeof useChat.getState>> = {},
) => useChat.setState({ messages, ...more });
const answering = (text: string, thinking: boolean) => ({
  phase: 'answering' as const,
  streaming: { id: 'now', turnId: 't1', full: text, text, thinking },
});
const presence = (p: ReturnType<typeof useLink.getState>['presence']): void =>
  useLink.setState({ presence: p });

// 8:00 tomorrow or today, whichever comes next.
const wake = () => {
  const d = new Date();
  if (d.getHours() >= 8) d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.toISOString();
};

export const SAMPLES: Record<string, () => void> = {
  connect: () => useLink.setState({ status: 'none' }),
  welcome: () => useLink.setState({ welcome: true }),
  home: () => {},
  asleep: () => {
    presence({ state: 'sleeping', until: wake() });
    useChat.setState({ draft: '明日の朝、起こしてくれる？', draftRev: 1 });
  },
  starting: () => presence({ state: 'starting' }),
  unreachable: () => presence({ state: 'unreachable' }),
  removed: () => useLink.setState({ status: 'removed' }),
  chat: () => chat(SAMPLE_CHAT),
  'chat+thread': () =>
    chat([
      ...SAMPLE_CHAT,
      me(1, 'ただいま'),
      her(1, 'なるほど、そうだったんですね。もう少し聞かせてもらえますか？'),
      me(2, 'ありがとう'),
      her(2, 'お疲れさまでした。今日はゆっくり休みましょうね。'),
    ]),
  'chat+sending': () =>
    chat([...SAMPLE_CHAT, me(1, 'ただいま', { read: false })], {
      phase: 'sending',
    }),
  'chat+thinking': () =>
    chat(
      [...SAMPLE_CHAT, me(1, 'もう一杯もらっていい？')],
      answering('', true),
    ),
  'chat+arriving': () =>
    chat(
      [...SAMPLE_CHAT, me(1, 'もう一杯もらっていい？')],
      answering('もちろんです。少しお待ちくださいね。', true),
    ),
  'chat+stopped': () =>
    chat([ASKED, her(0, 'おかえりなさい。本当に冷えましたね。', true)]),
  'chat+silent': () =>
    chat([...SAMPLE_CHAT, me(1, 'うん', { note: 'silent' })]),
  'chat+failed': () =>
    chat([...SAMPLE_CHAT, me(1, 'ありがとう', { note: 'failed' })]),
  'chat+forgotten': () =>
    chat([
      ...SAMPLE_CHAT,
      { id: 'gone', role: 'gone', at: AT },
      her(1, '忘れました。'),
    ]),
  'chat+busy': () => {
    chat(SAMPLE_CHAT, {
      draft: '手袋忘れた…。でも帰りに肉まん買った',
      draftRev: 1,
    });
    presence({ state: 'busy' });
  },
  'chat+lost': () => {
    chat([...SAMPLE_CHAT, me(1, 'もう一杯もらっていい？', { read: false })], {
      phase: 'sending',
    });
    presence({ state: 'unreachable' });
  },
};

// A connected phone, then the sample on top of it.
export function showSample(name: string) {
  useLink.setState({ status: 'linked', place: 'my-pc.example.ts.net' });
  SAMPLES[name]?.();
}
