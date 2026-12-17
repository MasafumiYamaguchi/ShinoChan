import { useEffect, useRef, useState } from '@lynx-js/react';
import type { PushReason, PushTest } from '../../door/client.js';
import { onShown } from '../../native/host.js';
import {
  type NotifyStatus,
  notify,
  type PcAnswer,
} from '../../native/notify.js';
import { currentDoor, forgetLink, useLink } from '../../state/link.js';
import { lostWords } from '../../state/words.js';
import { Group, GroupLabel, Row } from '../../ui/Row.js';
import { Switch } from '../../ui/Switch.js';

// Why the PC cannot send (its pushReason).
export const PUSH_REASON: Record<PushReason, string> = {
  no_key: 'PC に FCM の認証鍵がありません（no_key）',
  unhealthy: 'PC から FCM への送信が失敗しています（unhealthy）',
};
// The PC has no such route: an older one, or notifications are off there.
export const NOT_OFFERED = 'PC 側で通知機能が無効です（HTTP 404）';

// What the test button came to.
export function testWords(answer: PushTest): string {
  if (answer === 'none') return NOT_OFFERED;
  if (answer === 'no-token')
    return 'FCM トークンが PC に未登録です（HTTP 409 no_token）';
  if (answer === 'lost') return lostWords();
  if (answer === 'removed')
    return 'この端末の登録が PC にありません（HTTP 401 unauthorized）';
  if ('sent' in answer) return '送信しました';
  return answer.off
    ? `${PUSH_REASON[answer.off]}（HTTP 409 push_off）`
    : 'PC 側で通知が停止中です（HTTP 409 push_off）';
}

// Notifications: whether the PC wakes this phone when she has something to say. Shown only
// where both can: a host with Firebase settings, and a PC that says how its sending is.
export function NotifyGroup() {
  const push = useLink((s) => s.push);
  const [status, setStatus] = useState<NotifyStatus | null>(null);
  // What the PC said the last time it was told (here), and the test's answer.
  const [pc, setPc] = useState<PcAnswer>(null);
  const [tested, setTested] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    const read = () =>
      void notify.status().then((s) => alive.current && setStatus(s));
    read();
    // Back from the phone's settings (where notifications may have been allowed).
    const stop = onShown((on) => {
      if (on) read();
    });
    return () => {
      alive.current = false;
      stop();
    };
  }, []);

  if (!push || status === null || status === 'unsupported') return null;
  const on = status === 'on' || status === 'denied';

  const toggle = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    setTested(null);
    const answer = await notify.enable(next);
    if (!alive.current) return;
    setBusy(false);
    setStatus(answer.status);
    setPc(answer.pc);
  };
  const test = async () => {
    const door = currentDoor();
    if (!door || busy) return;
    setBusy(true);
    setTested('…');
    const answer = await door.testPush();
    if (answer === 'removed') forgetLink(door);
    if (!alive.current) return;
    setBusy(false);
    setTested(testWords(answer));
  };

  return (
    <>
      <GroupLabel label="通知" />
      <Group>
        <Row
          icon="bell"
          tone="blush"
          label="しのからの通知"
          sub={why(status, pc, push.on ? null : push.reason)}
          trailing={
            <Switch
              checked={on}
              label="しのからの通知"
              onChange={(next) => void toggle(next)}
            />
          }
        />
        {on ? (
          <Row
            icon="check"
            label="テスト通知を送信"
            value={tested ?? undefined}
            divider
            onTap={() => void test()}
          />
        ) : null}
      </Group>
    </>
  );
}

// Under the switch: what stands in the way, if anything.
function why(
  status: NotifyStatus,
  pc: PcAnswer,
  reason: PushReason | null,
): string | undefined {
  if (status === 'denied')
    return '通知の権限がありません（POST_NOTIFICATIONS 拒否）';
  if (status !== 'on') return undefined;
  if (pc === 'none') return NOT_OFFERED;
  if (pc === 'no_key' || pc === 'unhealthy') return PUSH_REASON[pc];
  if (reason) return PUSH_REASON[reason];
  if (pc === 'lost') return 'FCM トークン未登録（PC 応答なし。後で再送）';
  return undefined;
}
