import { useChat } from '../../state/chat.js';
import { Avatar } from '../../ui/Avatar.js';
import { Typing } from '../../ui/Typing.js';
import styles from '../Room.module.css';
import { CUT_LINES, isLong, type Line } from './lines.js';

type Props = {
  line: Line;
  // How faded: the two oldest of a full column.
  age: number | null;
  perLine: number;
  // The long ones opened, and the most an opened one takes.
  open: boolean;
  openHeight: number;
  onToggle: () => void;
  // A short one was pressed: to the conversation.
  onTalk: () => void;
};

const AGE = [styles.old, styles.older];

export function RoomLine({ line, age, onTalk, ...words }: Props) {
  return (
    <view className={`${styles.line} ${age === null ? '' : (AGE[age] ?? '')}`}>
      <view className={styles.face}>
        {line.who === 'shino' ? <Avatar size={24} /> : null}
      </view>
      {line.kind === 'arriving' ? (
        <Arriving {...words} />
      ) : line.kind === 'short' ? (
        <view
          className={`${styles.bubble} ${styles.short} ${line.who === 'me' ? styles.mine : ''}`}
          accessibility-element
          accessibility-label={line.text}
          accessibility-traits="button"
          bindtap={onTalk}
        >
          <text className={`${styles.text} ${styles.cut}`} text-maxline="1">
            {line.text}
          </text>
        </view>
      ) : (
        <Words text={line.text} mine={line.who === 'me'} {...words} />
      )}
    </view>
  );
}

type WordsProps = Pick<
  Props,
  'perLine' | 'open' | 'openHeight' | 'onToggle'
> & { text: string; mine?: boolean };

// A bubble. A long text is cut, and the whole bubble is pressed for the rest.
function Words({
  text,
  mine = false,
  perLine,
  open,
  openHeight,
  onToggle,
}: WordsProps) {
  const long = isLong(text, perLine);
  const said = (
    <text
      className={`${styles.text} ${long && !open ? styles.cut : ''}`}
      text-maxline={long && !open ? `${CUT_LINES}` : '-1'}
    >
      {text}
    </text>
  );
  return (
    <view
      className={`${styles.bubble} ${mine ? styles.mine : ''}`}
      bindtap={long ? onToggle : undefined}
    >
      {long && open ? (
        <scroll-view
          scroll-orientation="vertical"
          style={{ maxHeight: `${openHeight}px` }}
        >
          {said}
        </scroll-view>
      ) : (
        said
      )}
      {long ? (
        <view
          accessibility-element
          accessibility-label={open ? '閉じる' : 'もっと見る'}
          accessibility-traits="button"
        >
          <text className={styles.more}>{open ? '閉じる' : 'もっと見る'}</text>
        </view>
      ) : null}
    </view>
  );
}

// The one reply still arriving: it alone subscribes to its words, as in the conversation.
function Arriving(props: Omit<WordsProps, 'text'>) {
  const text = useChat((s) => s.streaming?.text ?? '');
  const full = useChat((s) => s.streaming?.full ?? '');
  const thinking = useChat((s) => s.streaming?.thinking ?? false);
  const queued = useChat((s) => s.streaming?.queued ?? null);
  const dots = thinking && text === full;
  return (
    <view className={styles.column}>
      {text ? <Words text={text} {...props} /> : null}
      {text && dots ? <view className={styles.gap} /> : null}
      {dots ? <Typing className={styles.typing} /> : null}
      {queued !== null ? (
        <view className={styles.bubble}>
          <text className={styles.text}>{`順番待ち（${queued} 番目）`}</text>
        </view>
      ) : null}
    </view>
  );
}
