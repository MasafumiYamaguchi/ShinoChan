import type { AppJob, AppWhy } from '../door/client.js';

// How a job is told: in the conversation's card and in the tool box.

const WHY: Record<AppWhy, string> = {
  size: 'うまく作れませんでした。頼み方を少し変えて、もう一度言ってください',
  shape: 'うまく作れませんでした。頼み方を少し変えて、もう一度言ってください',
  url: 'うまく作れませんでした。頼み方を少し変えて、もう一度言ってください',
  script: 'うまく作れませんでした。頼み方を少し変えて、もう一度言ってください',
  timeout: '時間がかかりすぎて、作れませんでした',
  budget: '今は道具を作れないみたいです',
  limit: '今日はもう道具を作れません',
  writer: '今は道具を作れないみたいです',
  full: '道具箱がいっぱいです。使わない道具を消してください',
  stopped: 'PC が止まったので、作れませんでした',
  cancelled: 'やめました',
};

export const jobTitle = (job: Pick<AppJob, 'op' | 'name' | 'state'>) => {
  const mend = job.op === 'revise';
  if (job.state === 'writing')
    return `「${job.name}」を${mend ? '直しています' : '作っています'}`;
  if (job.state === 'done')
    return `「${job.name}」${mend ? 'を直しました' : 'ができました'}`;
  return `「${job.name}」を${mend ? '直せませんでした' : '作れませんでした'}`;
};

export const jobSub = (job: Pick<AppJob, 'state' | 'why'>) =>
  job.state === 'writing'
    ? 'できたらお知らせします'
    : job.state === 'failed'
      ? WHY[job.why ?? 'writer']
      : '';

// Before a job is stopped: making an app is paid for, and what was spent is not given back.
export const STOP_ASK = '作るのをやめますか？ここまでの分の費用は戻りません';
