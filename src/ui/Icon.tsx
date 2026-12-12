import type { ColorToken } from '../theme/colors.js';
import { useColor } from '../theme/store.js';
import { ICONS, type IconName } from './icons.js';

const SIZE = { md: 24, sm: 20, xs: 16, mark: 14 } as const;

type Props = {
  name: IconName;
  size?: keyof typeof SIZE;
  color?: ColorToken;
};

export function Icon({ name, size = 'md', color = 'ink' }: Props) {
  const px = SIZE[size];
  const stroke = useColor(color);
  const content = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="${size === 'mark' ? 2.5 : 2}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name].split('currentColor').join(stroke)}</svg>`;
  return (
    <svg content={content} style={{ width: `${px}px`, height: `${px}px` }} />
  );
}
