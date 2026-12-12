import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';

import { Route, Routes } from 'react-router';
import { ProbeScene } from './dev/ProbeScene.js';
import { PROBE_ON, probe } from './dev/probe.js';
import { StartScene } from './dev/startScene.js';
import { AttachSheet } from './overlays/AttachSheet.js';
import { Drawer } from './overlays/Drawer.js';
import { Companion } from './screens/Companion.js';
import { Connect, Welcome } from './screens/Connect.js';
import { Settings } from './screens/Settings.js';
import { Talk } from './screens/Talk.js';
import { Voice } from './screens/Voice.js';
import { useLink } from './state/link.js';
import { useTheme } from './theme/store.js';

// Rendered inside a MemoryRouter (index.tsx; tests give their own).
// Voice, Companion, Drawer and AttachSheet are built but nothing leads to them yet:
// what they show is not real until the PC can give it.
export function App() {
  const theme = useTheme((s) => s.theme);
  return (
    <view {...probe('root')} className={`theme-${theme} app`}>
      <Routes>
        <Route path="/" element={<First />} />
        <Route path="/connect" element={<Connect again />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/voice" element={<Voice />} />
        <Route path="/companion" element={<Companion />} />
      </Routes>
      <Drawer />
      <AttachSheet />
      <ProbeScene />
      {PROBE_ON ? <StartScene /> : null}
    </view>
  );
}

// The conversation, once this phone has been connected.
function First() {
  const status = useLink((s) => s.status);
  const welcome = useLink((s) => s.welcome);
  if (status === 'none') return <Connect />;
  return welcome ? <Welcome /> : <Talk />;
}
