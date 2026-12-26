import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';

import { Route, Routes, useLocation } from 'react-router';
import { ProbeScene } from './dev/ProbeScene.js';
import { PROBE_ON, probe } from './dev/probe.js';
import { StartScene } from './dev/startScene.js';
import { Host } from './Host.js';
import { Drawer } from './overlays/Drawer.js';
import { Apps } from './screens/Apps.js';
import { Companion } from './screens/Companion.js';
import { Confirm } from './screens/Confirm.js';
import { Connect, Welcome } from './screens/Connect.js';
import { Cost } from './screens/Cost.js';
import { Holds } from './screens/Holds.js';
import { DayScreen } from './screens/history/Day.js';
import { Search } from './screens/history/Search.js';
import { Jobs } from './screens/Jobs.js';
import { Room } from './screens/Room.js';
import { Self } from './screens/Self.js';
import { SelfThread } from './screens/SelfThread.js';
import { Sends } from './screens/Sends.js';
import { Settings } from './screens/Settings.js';
import { Talk } from './screens/Talk.js';
import { Trash } from './screens/Trash.js';
import { Undos } from './screens/Undos.js';
import { useLink } from './state/link.js';
import { useTheme } from './theme/store.js';
import { Screen } from './ui/Screen.js';

// Rendered inside a MemoryRouter (index.tsx; tests give their own).
export function App() {
  const theme = useTheme((s) => s.theme);
  // A trust screen has nothing over it: no drawer, no sheet, no dev scene.
  const trusted = useLocation().pathname.startsWith('/confirm/');
  return (
    <view {...probe('root')} className={`theme-${theme} app`}>
      <Routes>
        <Route path="/" element={<First />} />
        <Route path="/connect" element={<Connect again />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/companion" element={<Companion />} />
        <Route path="/apps" element={<Apps />} />
        <Route path="/apps/trash" element={<Trash />} />
        <Route path="/undos" element={<Undos />} />
        <Route path="/holds" element={<Holds />} />
        <Route path="/jobs" element={<Jobs />} />
        <Route path="/room" element={<Room />} />
        <Route path="/self" element={<Self />} />
        <Route path="/self/:id" element={<SelfThread />} />
        <Route path="/cost" element={<Cost />} />
        <Route path="/sends" element={<Sends />} />
        <Route path="/search" element={<Search />} />
        <Route path="/history/:day" element={<DayScreen />} />
        <Route path="/confirm/:kind/:id" element={<Confirm />} />
      </Routes>
      {trusted ? null : <Drawer />}
      <Host />
      {trusted ? null : <ProbeScene />}
      {PROBE_ON && !trusted ? <StartScene /> : null}
    </view>
  );
}

// The conversation, once this phone has been connected.
function First() {
  const status = useLink((s) => s.status);
  const welcome = useLink((s) => s.welcome);
  // A moment, while the phone's key store is read.
  if (status === 'opening') return <Screen>{null}</Screen>;
  if (status === 'none') return <Connect />;
  return welcome ? <Welcome /> : <Talk />;
}
