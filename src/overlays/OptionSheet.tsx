import {
  SheetBackdrop,
  SheetContent,
  SheetHandle,
  SheetRoot,
  SheetView,
} from '@lynx-js/lynx-ui';
import { useSheetScreen } from '../state/insets.js';
import { Icon } from '../ui/Icon.js';
import { Row } from '../ui/Row.js';
import { FIT, useFloatingSurface } from './floating.js';
import styles from './OptionSheet.module.css';

export type Option<T extends string> = {
  value: T;
  label: string;
  sub?: string;
};

type Props<T extends string> = {
  open: boolean;
  title: string;
  options: readonly Option<T>[];
  value: T;
  onSelect: (value: T) => void;
  onClose: () => void;
};

// A bottom sheet to pick one of a setting's values. Picking applies it and closes.
export function OptionSheet<T extends string>({
  open,
  title,
  options,
  value,
  onSelect,
  onClose,
}: Props<T>) {
  const screen = useSheetScreen();
  const surface = useFloatingSurface();
  return (
    <SheetRoot
      {...screen}
      snapPoints={FIT}
      initialSnap={0}
      show={open}
      onShowChange={(show) => {
        if (!show) onClose();
      }}
    >
      <SheetView className={styles.viewport}>
        <SheetBackdrop className={styles.scrim} clickToClose={true} />
        <SheetContent
          className={styles.sheet}
          innerClassName={styles.inner}
          surface={surface}
        >
          <SheetHandle className={styles.handle} />
          <text className={`t-headline ${styles.title}`}>{title}</text>
          {options.map((o, i) => {
            const on = o.value === value;
            return (
              <Row
                key={o.value}
                label={o.label}
                sub={o.sub}
                strong={on}
                selected={on}
                compact
                divider={i > 0}
                dividerInset={4}
                trailing={
                  on ? <Icon name="check" size="sm" color="accent" /> : null
                }
                onTap={() => {
                  onSelect(o.value);
                  onClose();
                }}
              />
            );
          })}
        </SheetContent>
      </SheetView>
    </SheetRoot>
  );
}
