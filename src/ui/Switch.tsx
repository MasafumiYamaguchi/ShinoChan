import { SwitchThumb, SwitchTrack, Switch as UiSwitch } from '@lynx-js/lynx-ui';

import { probe } from '../dev/probe.js';
import styles from './Switch.module.css';

type Props = {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
  // Layout probe name (dev builds; see src/dev/probe.ts).
  probeName?: string;
};

// lynx-ui's headless Switch with the design system's look (52x32, accent when on).
export function Switch({ checked, label, onChange, probeName }: Props) {
  return (
    <UiSwitch
      className={styles.switch}
      checked={checked}
      onChange={onChange}
      switchProps={{
        ...probe(probeName),
        'accessibility-element': true,
        'accessibility-label': label,
      }}
    >
      <SwitchTrack className={styles.track} />
      <SwitchThumb className={styles.thumb} />
    </UiSwitch>
  );
}
