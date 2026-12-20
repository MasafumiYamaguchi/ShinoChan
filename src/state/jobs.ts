import { create } from 'zustand';
import type { Job, JobAnswer, JobWhy } from '../door/client.js';
import { type JobPress, jobHost } from '../native/job.js';
import type { Load } from './book.js';
import { currentDoor, forgetLink, useLink } from './link.js';
import { dollars, lostWords } from './words.js';

// The jobs the PC keeps (docs/connection.md, 「仕事」): what the back seat is doing, what waits
// its place, and what stopped. The PC keeps them and runs them; the presses of 「止める」 and
// 「続ける」 are the host's (src/native/job.ts).

// ready: can be pressed. working: asked (which one). says: why the last press did not work.
export type JobPhase = 'ready' | 'working';
export type JobEntry = {
  phase: JobPhase;
  press: JobPress | null;
  says: string | null;
};

type JobsState = {
  // Newest first, as the PC gave them.
  list: Job[];
  entries: Record<string, JobEntry>;
  load: Load;
};
const START: JobsState = { list: [], entries: {}, load: 'idle' };
export const useJobs = create<JobsState>(() => START);
const set = useJobs.setState;

export const STATE_LABEL = {
  queued: '順番待ち',
  running: '実行中',
  paused: '一時停止',
  interrupted: '中断',
  done: '完了',
  failed: '失敗',
} as const;

// The cause as a short technical word (the PC's detail where it has one).
const WHY_LABEL: Record<JobWhy, string> = {
  time: '時間で区切り',
  money: '金額の上限',
  error: 'エラー',
  owner: '手動で停止',
  restart: '再起動',
  expired: '2 時間経過',
  picture: '写真の回',
  steps: '段数の上限',
  busy: '会話に譲った',
};

// "中断・金額の上限" / "中断・エラー（HTTP 529）".
export function stateLine(j: Job): string {
  const state = STATE_LABEL[j.state];
  if (!j.why) return state;
  const why = WHY_LABEL[j.why];
  return `${state}・${j.detail ? `${why}（${j.detail}）` : why}`;
}

export const moneyLine = (j: Job) =>
  `${dollars(j.usedUsd)} / ${dollars(j.budgetUsd)}・${j.steps} 段`;

// The stopped ones the PC offers 「続ける」 for.
export const continuable = (list: Job[]) => list.filter((j) => j.canContinue);

const REMOVED = 'この端末の登録が PC にありません（HTTP 401 unauthorized）';
export const UNSUPPORTED = 'このホストは仕事の操作に対応していません';
export const NO_JOBS = 'PC 側で仕事の機能が無効です（HTTP 404 no_route）';
export const STARTING = 'PC が起動処理中です（HTTP 503 starting）';

type Says = { says: string; read: boolean };
const withState = (
  what: string,
  code: number,
  error: string,
  s: Job['state'] | null,
) => `${what}（HTTP ${code} ${error}${s ? `、${STATE_LABEL[s]}` : ''}）`;

// What a press came to, as the one line it leaves under the job (null: it worked). read:
// the list is read again (what this phone knew of the job is not what the PC has).
export function says(a: JobAnswer | 'unsupported' | 'invalid'): Says | null {
  if (a === 'unsupported') return { says: UNSUPPORTED, read: false };
  if (a === 'invalid')
    return { says: '仕事の ID が正しくありません', read: false };
  switch (a.kind) {
    case 'pressed':
      return null;
    case 'not_stoppable':
      return {
        says: withState('止められません', a.code, a.kind, a.state),
        read: true,
      };
    case 'not_continuable':
      return {
        says: withState('続けられません', a.code, a.kind, a.state),
        read: true,
      };
    case 'not_resumable':
      return {
        says: withState('続きの段がありません', a.code, a.kind, a.state),
        read: true,
      };
    case 'no_job':
      return {
        says: `仕事が見つかりません（HTTP ${a.code} no_job）`,
        read: true,
      };
    case 'bad':
      return { says: `HTTP ${a.code} ${a.error}`, read: false };
    case 'none':
      return { says: NO_JOBS, read: false };
    case 'starting':
      return { says: STARTING, read: false };
    case 'removed':
      return { says: REMOVED, read: false };
    case 'lost':
      return { says: lostWords(), read: false };
  }
}

const patch = (id: string, e: Partial<JobEntry>) =>
  set((s) => ({
    entries: {
      ...s.entries,
      [id]: {
        ...{ phase: 'ready', press: null, says: null },
        ...s.entries[id],
        ...e,
      },
    },
  }));

// Presses it: the host asks the PC with the confirm mark. The same press can be made again
// when it did not work (the PC answers the same to a second press of one that did).
export async function pressJob(id: string, what: JobPress) {
  const job = useJobs.getState().list.find((j) => j.id === id);
  if (!job || useJobs.getState().entries[id]?.phase === 'working') return;
  if (what === 'stop' ? !job.canStop : !job.canContinue) return;
  const nth = useLink.getState().nth;
  patch(id, { phase: 'working', press: what, says: null });
  const answer = await jobHost.press(id, what);
  // Another link came meanwhile: this one is not its.
  if (nth !== useLink.getState().nth) return;
  if (typeof answer === 'object' && answer.kind === 'removed')
    forgetLink(currentDoor());
  const said = says(answer);
  patch(id, { phase: 'ready', press: null, says: said?.says ?? null });
  if (typeof answer === 'object' && answer.kind === 'pressed') {
    // The state the PC says, at once; the list then says the rest.
    const { state, budgetUsd } = answer;
    set((s) => ({
      list: s.list.map((j) =>
        j.id === id
          ? {
              ...j,
              state,
              budgetUsd,
              why: state === 'paused' ? 'owner' : null,
              detail: '',
              canStop: state === 'queued' || state === 'running',
              canContinue: false,
              addUsd: null,
            }
          : j,
      ),
    }));
  }
  if (!said || said.read) void loadJobs();
}

// --- The list --------------------------------------------------------------------------

// The reading in charge: one at a time, the newest wins.
let reading = 0;

export async function loadJobs() {
  const door = currentDoor();
  if (!door) return;
  const me = ++reading;
  set((s) => ({ load: s.load === 'ready' ? 'ready' : 'loading' }));
  const jobs = await door.jobs();
  if (me !== reading || door !== currentDoor()) return;
  if (jobs === 'removed') return forgetLink(door);
  if (typeof jobs === 'string') {
    set({ load: jobs === 'none' ? 'none' : 'failed' });
    return;
  }
  set({ list: jobs, load: 'ready' });
}

// A new link: what the one before had is not this one's.
useLink.subscribe((now, before) => {
  if (now.nth !== before.nth) resetJobs();
});

export function resetJobs() {
  reading++;
  set(START, true);
}
