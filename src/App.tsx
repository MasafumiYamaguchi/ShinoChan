import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';

import { Route, Routes } from 'react-router';
import { ProbeScene } from './dev/ProbeScene.js';
import { PROBE_ON, probe } from './dev/probe.js';
import { StartScene } from './dev/startScene.js';
import { AttachSheet } from './overlays/AttachSheet.js';
import { Drawer } from './overlays/Drawer.js';
import { Chat } from './screens/Chat.js';
import { Companion } from './screens/Companion.js';
import { Home } from './screens/Home.js';
import { Settings } from './screens/Settings.js';
import { Voice } from './screens/Voice.js';
import { useTheme } from './theme/store.js';

// Rendered inside a MemoryRouter (index.tsx; tests give their own).
export function App() {
  const theme = useTheme((s) => s.theme);
  return (
    <view {...probe('root')} className={`theme-${theme} app`}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/chat" element={<Chat />} />
        <Route path="/voice" element={<Voice />} />
        <Route path="/companion" element={<Companion />} />
        <Route path="/settings" element={<Settings />} />
      </Routes>
      <Drawer />
      <AttachSheet />
      <ProbeScene />
      {PROBE_ON ? <StartScene /> : null}
    </view>
  );
}
