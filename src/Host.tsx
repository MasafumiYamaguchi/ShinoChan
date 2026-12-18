import { useEffect, useRef, useState } from '@lynx-js/react';
import { useLocation, useNavigate } from 'react-router';

import { apps } from './native/apps.js';
import { onBack, onHostProps, onShown } from './native/host.js';
import { notify } from './native/notify.js';
import { trust } from './native/trust.js';
import { cancelOpening, checkJobs } from './state/apps.js';
import { follow, resume, sendFromApp, useChat } from './state/chat.js';
import { readInsets } from './state/insets.js';
import { restoreLink, setShown, useLink } from './state/link.js';
import {
  loadNotices,
  openDone,
  openNotice,
  seeIfLooking,
  useNotices,
} from './state/notices.js';
import { trustCame } from './state/trust.js';
import { tellMe, useUi } from './state/ui.js';
import { followPhone, restoreTheme } from './theme/store.js';

// What ties the app to the phone it runs on: what was kept from the last time, its theme
// and bars, and its back gesture. Renders nothing.
export function Host() {
  const nav = useNavigate();
  const { pathname, key } = useLocation();
  const here = useRef({ nav, pathname, key });
  here.current = { nav, pathname, key };
  const nth = useLink((s) => s.nth);
  const status = useLink((s) => s.status);
  const state = useLink((s) => s.presence.state);
  const stray = useLink((s) => s.strayTurn);
  // A call the PC holds for this phone's 「実行」: its trust screen, once per call.
  const approving = useChat((s) => s.approving?.id ?? null);
  // A tapped notification of an app's: the tool box, not the conversation.
  const openApp = useNotices(
    (s) => s.open && s.list.some((n) => n.id === s.open && n.kind === 'app'),
  );

  // The conversation, at that notice.
  const goToNotice = (id: string) => {
    openNotice(id);
    const { nav, pathname } = here.current;
    useUi.getState().setDrawer(false);
    useUi.getState().setSheet(null);
    if (pathname !== '/') nav('/', { replace: true });
  };

  // A send's notification: its trust screen. Gone to from an effect of its own, once the
  // router is there (its navigate does nothing while the app is still being mounted).
  const [trustAsked, askTrust] = useState<{ kind: string; id: string } | null>(
    null,
  );
  const goToTrust = (kind: string, id: string) => {
    const { nav, pathname } = here.current;
    useUi.getState().setDrawer(false);
    useUi.getState().setSheet(null);
    const to = `/confirm/${kind}/${id}`;
    if (pathname === to) return;
    nav(to, { replace: pathname.startsWith('/confirm/') });
  };

  useEffect(() => {
    void restoreTheme();
    void restoreLink();
    // The app was started by tapping a notification.
    const pending = notify.pendingOpen();
    if (pending) goToNotice(pending);
    const stops = [
      trust.onMessage(trustCame),
      trust.onOpen((kind, id) => askTrust({ kind, id })),
      () => trust.listen(false),
      onShown((on) => {
        setShown(on);
        // Out of sight: an app still on its way is not opened when nobody looks.
        if (!on) cancelOpening();
        if (on) {
          void loadNotices();
          seeIfLooking();
          // The token may have changed, or notifications been allowed in the phone's
          // settings meanwhile: the PC is told anew (nothing is done while they are off).
          notify.register();
        }
      }),
      // Came while the app was in front: the phone showed nothing. An app's job may be
      // over.
      notify.onNotice(() => {
        void loadNotices();
        checkJobs();
      }),
      // A mini-app's words for her (the host has checked the touch and its limits).
      apps.onSend((ask) => apps.answerSend(ask.req, sendFromApp(ask))),
      apps.onClosed((why) => {
        if (why === 'gone')
          tellMe('道具の WebView が終了しました（render process gone）');
        if (why === 'flood')
          tellMe(
            '道具のメッセージ数が上限（毎秒 150 件）を超えたため閉じました',
          );
      }),
      notify.onOpen(goToNotice),
      onHostProps(() => {
        readInsets();
        followPhone();
      }),
      onBack(() => {
        const ui = useUi.getState();
        const { nav, pathname, key } = here.current;
        if (ui.sheet) ui.setSheet(null);
        else if (ui.drawer) ui.setDrawer(false);
        else if (pathname === '/') return false;
        else if (key === 'default') nav('/', { replace: true });
        else nav(-1);
        return true;
      }),
    ];
    // The trust screens: heard first, then the host told the page listens (from then on a
    // notification's screen comes as shinoOpenTrust), then the one that came before.
    trust.listen(true);
    const trustPending = trust.pending();
    if (trustPending) askTrust(trustPending);
    return () => {
      for (const stop of stops) stop();
    };
  }, []);

  useEffect(() => {
    if (trustAsked) goToTrust(trustAsked.kind, trustAsked.id);
  }, [trustAsked]);

  useEffect(() => {
    if (approving && trust.available)
      askTrust({ kind: 'approve', id: approving });
  }, [approving]);

  useEffect(() => {
    if (!openApp) return;
    openDone();
    if (here.current.pathname !== '/apps') here.current.nav('/apps');
  }, [openApp]);

  // Connected, or she is back: what was said lately is on the screen again. An answer that
  // was still coming when the app was closed is followed to its end.
  useEffect(() => {
    if (status !== 'linked') return;
    if (stray) follow(stray);
    else if (state !== 'unreachable' && state !== 'starting') void resume();
  }, [status, nth, state, stray]);
  return null;
}
