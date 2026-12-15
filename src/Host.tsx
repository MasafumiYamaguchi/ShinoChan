import { useEffect, useRef } from '@lynx-js/react';
import { useLocation, useNavigate } from 'react-router';

import { onBack, onHostProps, onShown } from './native/host.js';
import { notify } from './native/notify.js';
import { follow, resume } from './state/chat.js';
import { readInsets } from './state/insets.js';
import { restoreLink, setShown, useLink } from './state/link.js';
import { loadNotices, openNotice, seeIfLooking } from './state/notices.js';
import { useUi } from './state/ui.js';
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

  // The conversation, at that notice.
  const goToNotice = (id: string) => {
    openNotice(id);
    const { nav, pathname } = here.current;
    useUi.getState().setDrawer(false);
    useUi.getState().setSheet(null);
    if (pathname !== '/') nav('/', { replace: true });
  };

  useEffect(() => {
    void restoreTheme();
    void restoreLink();
    // The app was started by tapping a notification.
    const pending = notify.pendingOpen();
    if (pending) goToNotice(pending);
    const stops = [
      onShown((on) => {
        setShown(on);
        if (on) {
          void loadNotices();
          seeIfLooking();
          // The token may have changed, or notifications been allowed in the phone's
          // settings meanwhile: the PC is told anew (nothing is done while they are off).
          notify.register();
        }
      }),
      // Came while the app was in front: the phone showed nothing.
      notify.onNotice(() => void loadNotices()),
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
    return () => {
      for (const stop of stops) stop();
    };
  }, []);

  // Connected, or she is back: what was said lately is on the screen again. An answer that
  // was still coming when the app was closed is followed to its end.
  useEffect(() => {
    if (status !== 'linked') return;
    if (stray) follow(stray);
    else if (state !== 'unreachable' && state !== 'starting') void resume();
  }, [status, nth, state, stray]);
  return null;
}
