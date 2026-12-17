import type { AppJob, AppWhy } from '../door/client.js';

// How a job is told: in the conversation's card and in the tool box.

// The PC's why (its app writer and the lint of the page it wrote, retried once).
const WHY: Record<AppWhy, string> = {
  size: 'サイズ上限を超えました（HTML 64 KiB または出力トークン上限）',
  shape: '形式エラー（HTML の構造検査で不合格）',
  url: '外部 URL を含むため拒否しました',
  script: 'script の構文エラー（コンパイル不可）',
  timeout: 'タイムアウトしました（5 分）',
  budget: '予算上限に達しました（課金の予約を拒否）',
  limit: '1 日の作成回数の上限に達しました',
  writer: '書き手のモデルでエラーが発生しました',
  full: '道具箱が満杯です（上限 50 個・16 MiB）',
  stopped: '作成中に PC が停止しました',
  cancelled: 'キャンセルしました',
};

export const jobTitle = (job: Pick<AppJob, 'op' | 'name' | 'state'>) => {
  const mend = job.op === 'revise';
  if (job.state === 'writing')
    return `「${job.name}」を${mend ? '修正中' : '作成中'}`;
  if (job.state === 'done')
    return `「${job.name}」を${mend ? '修正しました' : '作成しました'}`;
  return `「${job.name}」の${mend ? '修正' : '作成'}に失敗しました`;
};

export const jobSub = (job: Pick<AppJob, 'state' | 'why'>) =>
  job.state === 'failed' ? WHY[job.why ?? 'writer'] : '';

// Before a job is stopped: making an app is paid for, and what was spent is not given back.
export const STOP_ASK = '作成を中止しますか？ここまでの費用は戻りません';
