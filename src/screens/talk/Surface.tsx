import {
  SliderIndicator,
  SliderRoot,
  SliderThumb,
  SliderTrack,
} from '@lynx-js/lynx-ui';
import {
  Component as Base,
  memo,
  type ReactNode,
  useEffect,
  useLynxGlobalEventListener,
  useRef,
  useState,
} from '@lynx-js/react';
import type { CSSProperties, NodesRef } from '@lynx-js/types';

import { freshSteps, type Steps } from '../../a2ui/functions.js';
import {
  actionName,
  actionOf,
  asBool,
  asNumber,
  asText,
  asTextList,
  boundPath,
  type Component,
  callOf,
  getAt,
  isId,
  labelOf,
  lookUp,
  MAX_DEPTH,
  plainText,
  pressOf,
  resolve,
  resolvePath,
  type Surface,
  str,
} from '../../a2ui/model.js';
import {
  isolate,
  TRUST_NOTE,
  type TrustActionDef,
  type TrustSlot,
  trustLike,
} from '../../a2ui/trust.js';
import { apps } from '../../native/apps.js';
import { act, canTalk, useChat } from '../../state/chat.js';
import { useLink } from '../../state/link.js';
import { remindFrom } from '../../state/remind.js';
import {
  setSurfaceTyping,
  useSurfaces,
  writeData,
  writeMany,
} from '../../state/surfaces.js';
import type { ColorToken } from '../../theme/colors.js';
import { Icon } from '../../ui/Icon.js';
import type { IconName } from '../../ui/icons.js';
import { ownSwipe } from '../../ui/swipeRight.js';
import { writeInputSoon } from '../../ui/writeInput.js';
import styles from './Surface.module.css';
import { ChartView, TimerView } from './SurfaceExt.js';

// An A2UI surface under her reply: the basic catalog's components this app draws
// (docs/connection.md, 「画面の部品」). What it does not know it leaves out: Image, Video and
// AudioPlayer too, which would fetch from somewhere else.

// So many components drawn at most in one drawing of the surface, all of it (the bodies of
// tabs and modals count too); or of a tab or modal that redraws alone.
const BUDGET = 400;
// So many items of a template at most.
const MAX_ITEMS = 100;

type Tone = 'ink' | 'muted' | 'on-primary';
type Ctx = {
  surface: Surface;
  // She can be talked to: buttons work.
  can: boolean;
  budget: { left: number };
  // A surface of the shino-1 catalog: its functions' steps in this drawing.
  steps?: Steps;
  // A trust screen (TrustView): its slots, note and actions, from the host and the table.
  // Without it (every surface of the conversation) none of them is drawn.
  trust?: TrustDraw;
};

// What a trust screen draws beside its components: never in its data model.
export type TrustDraw = {
  slots: Map<string, TrustSlot>;
  note: string | null;
  // The slot whose line is replaced by what happened (said), when there is something.
  stateSlot: string;
  said: string | null;
  actions: {
    def: TrustActionDef;
    label: string;
    on: boolean;
    press: () => void;
  }[];
};
type At = { base: string[]; depth: number; trail: string[]; tone: Tone };

const ICON_NAMES: Record<string, IconName> = {
  check: 'check',
  done: 'check',
  close: 'close',
  add: 'plus',
  star: 'star',
  warning: 'warning',
  error: 'warning',
  info: 'info',
  help: 'info',
  search: 'search',
  send: 'arrow-up',
  delete: 'trash',
  settings: 'sliders',
  favorite: 'heart',
  edit: 'edit',
  menu: 'menu',
  refresh: 'refresh',
  person: 'user',
  accountCircle: 'user',
  notifications: 'bell',
  camera: 'camera',
  photo: 'image',
  attachFile: 'file',
  moreHoriz: 'more',
  moreVert: 'more',
  arrowForward: 'chevron-right',
  arrowBack: 'chevron-left',
  expandMore: 'chevron-down',
  lock: 'shield',
  copy: 'copy',
  mic: 'mic',
  bookmark: 'bookmark',
};

const JUSTIFY: Record<string, CSSProperties['justifyContent']> = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  spaceBetween: 'space-between',
  'space-between': 'space-between',
  spaceAround: 'space-around',
  'space-around': 'space-around',
  spaceEvenly: 'space-evenly',
  'space-evenly': 'space-evenly',
};
const ALIGN: Record<string, CSSProperties['alignItems']> = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  stretch: 'stretch',
};

const TONE_CLASS: Record<Tone, string> = {
  ink: '',
  muted: styles.muted,
  'on-primary': styles.onPrimary,
};
const TONE_COLOR: Record<Tone, ColorToken> = {
  ink: 'ink',
  muted: 'ink-muted',
  'on-primary': 'on-primary',
};

// One surface that cannot be drawn takes nothing else with it: it is left out, until the
// PC changes it again (version).
type GuardProps = { version: number; children: ReactNode };
type GuardState = { broken: boolean; version: number };
export class Guard extends Base<GuardProps, GuardState> {
  state = { broken: false, version: this.props.version };
  static getDerivedStateFromProps(props: GuardProps, state: GuardState) {
    return props.version === state.version
      ? null
      : { broken: false, version: props.version };
  }
  static getDerivedStateFromError() {
    return { broken: true };
  }
  render() {
    return this.state.broken ? null : this.props.children;
  }
}

export const SurfaceView = memo(function SurfaceView({ id }: { id: string }) {
  const version = useSurfaces(
    (s) => s.surfaces.find((x) => x.id === id)?.version ?? 0,
  );
  return (
    <Guard version={version}>
      <Drawn id={id} />
    </Guard>
  );
});

function Drawn({ id }: { id: string }) {
  const surface = useSurfaces((s) => s.surfaces.find((x) => x.id === id));
  const phase = useChat((s) => s.phase);
  const status = useLink((s) => s.status);
  const presence = useLink((s) => s.presence);
  if (!surface) return null;
  const ctx: Ctx = {
    surface,
    can: canTalk({ phase }, { status, presence }),
    budget: { left: BUDGET },
    ...(surface.ext ? { steps: freshSteps() } : {}),
  };
  const root = node(ctx, 'root', {
    base: [],
    depth: 0,
    trail: [],
    tone: 'ink',
  });
  if (!root) return null;
  return (
    <view className={styles.row}>
      <view className={styles.surface}>{root}</view>
    </view>
  );
}

// The budget for a tab or modal: the surface's, when the surface is being drawn; a fresh
// one when only it redraws (a tab chosen, a modal opened), as the surface's is spent.
function useOwnBudget(ctx: Ctx): Ctx {
  const last = useRef<Ctx | null>(null);
  const alone = last.current === ctx;
  last.current = ctx;
  return alone
    ? {
        ...ctx,
        budget: { left: BUDGET },
        ...(ctx.steps ? { steps: freshSteps() } : {}),
      }
    : ctx;
}

// A component and what is under it. null: nothing to draw.
function node(ctx: Ctx, id: unknown, at: At): ReactNode | null {
  if (
    !isId(id) ||
    at.depth > MAX_DEPTH ||
    at.trail.includes(id) ||
    ctx.budget.left <= 0
  )
    return null;
  const c = ctx.surface.components.get(id);
  if (!c) return null;
  // A slot, a trusted part, or a name of one: never in the conversation.
  if (!ctx.trust && trustLike(c)) return null;
  ctx.budget.left--;
  const inner: At = { ...at, depth: at.depth + 1, trail: [...at.trail, id] };
  const value = (v: unknown) =>
    resolve(v, ctx.surface.data, at.base, ctx.steps);
  switch (c.component) {
    case 'Text': {
      const variant = str(c.variant);
      const look =
        variant === 'caption'
          ? styles.caption
          : /^h[1-5]$/.test(variant)
            ? styles.heading
            : styles.body;
      return (
        <text className={`${look} ${TONE_CLASS[at.tone]}`}>
          {plainText(asText(value(c.text)))}
        </text>
      );
    }
    case 'Row':
    case 'Column':
      return (
        <Stack
          ctx={ctx}
          c={c}
          at={inner}
          row={c.component === 'Row'}
          justify={str(c.justify)}
          align={str(c.align)}
        />
      );
    case 'List':
      return c.direction === 'horizontal' ? (
        <scroll-view
          scroll-orientation="horizontal"
          className={styles.hlist}
          {...ownSwipe}
        >
          <view className={styles.hlistInner}>
            {children(ctx, c, inner).map((child, i) => (
              <view
                key={child.key}
                className={`${styles.hcell} ${i ? styles.rowGap : ''}`}
              >
                {child.el}
              </view>
            ))}
          </view>
        </scroll-view>
      ) : (
        <Stack ctx={ctx} c={c} at={inner} row={false} justify="" align="" />
      );
    case 'Card': {
      const child = node(ctx, c.child, inner);
      return child ? <view className={styles.card}>{child}</view> : null;
    }
    case 'Divider':
      return (
        <view className={c.axis === 'vertical' ? styles.vline : styles.hline} />
      );
    case 'Icon': {
      const name = lookUp(ICON_NAMES, value(c.name));
      return name ? (
        <Icon name={name} size="sm" color={TONE_COLOR[at.tone]} />
      ) : null;
    }
    case 'Tabs':
      return <Tabs ctx={ctx} c={c} at={inner} />;
    case 'Modal':
      return <Modal ctx={ctx} c={c} at={inner} />;
    case 'Button':
      return <Button ctx={ctx} c={c} at={inner} />;
    case 'TextField':
      return <Field ctx={ctx} c={c} at={at} variant={str(c.variant)} />;
    case 'DateTimeInput':
      return <Field ctx={ctx} c={c} at={at} variant="dateTime" />;
    case 'CheckBox':
      return <CheckBox ctx={ctx} c={c} at={at} />;
    case 'ChoicePicker':
      return <ChoicePicker ctx={ctx} c={c} at={at} />;
    case 'Slider':
      return <Slider ctx={ctx} c={c} at={at} />;
    // A trust screen's own (TrustView only).
    case 'Slot': {
      const slot = ctx.trust?.slots.get(str(c.slot));
      if (!ctx.trust || !slot) return null;
      const said = slot.slot === ctx.trust.stateSlot ? ctx.trust.said : null;
      return <SlotView slot={slot} said={said} />;
    }
    case 'TrustNote':
      return ctx.trust?.note ? <NoteView note={ctx.trust.note} /> : null;
    case 'TrustActions':
      return ctx.trust?.actions.length ? (
        <ActionsView actions={ctx.trust.actions} />
      ) : null;
    // The shino-1 catalog's own.
    case 'Chart':
      return ctx.surface.ext ? (
        <ChartView
          kind={value(c.kind)}
          items={value(c.items)}
          unit={asText(value(c.unit))}
          max={value(c.max)}
        />
      ) : null;
    case 'Timer':
      return ctx.surface.ext ? (
        <TimerView
          mode={value(c.mode) === 'stopwatch' ? 'stopwatch' : 'countdown'}
          seconds={asNumber(value(c.seconds), 0)}
          label={plainText(asText(value(c.label)))}
        />
      ) : null;
    default:
      // Image, Video, AudioPlayer, and what this app does not know.
      return null;
  }
}

// What a container holds: the ids it names, or a template drawn once per item.
function children(
  ctx: Ctx,
  c: Component,
  at: At,
): { key: string; el: ReactNode; weight: number }[] {
  const out: { key: string; el: ReactNode; weight: number }[] = [];
  const add = (id: unknown, key: string, base: string[]) => {
    const el = node(ctx, id, { ...at, base });
    if (!el || !isId(id)) return;
    const weight = asNumber(ctx.surface.components.get(id)?.weight, 0);
    out.push({ key, el, weight: weight > 0 ? weight : 0 });
  };
  if (Array.isArray(c.children)) {
    const seen = new Set<string>();
    for (const id of c.children)
      if (isId(id) && !seen.has(id)) {
        seen.add(id);
        add(id, id, at.base);
      }
  } else if (typeof c.children === 'object' && c.children !== null) {
    const tpl = c.children as Record<string, unknown>;
    if (typeof tpl.path !== 'string' || !isId(tpl.componentId)) return out;
    const tplId = tpl.componentId;
    const path = resolvePath(tpl.path, at.base);
    const items = getAt(ctx.surface.data, path);
    if (Array.isArray(items))
      for (let i = 0; i < Math.min(items.length, MAX_ITEMS); i++)
        add(tplId, `${tplId}:${i}`, [...path, String(i)]);
    else if (typeof items === 'object' && items !== null)
      for (const key of Object.keys(items).slice(0, MAX_ITEMS))
        add(tplId, `${tplId}:${key}`, [...path, key]);
  }
  return out;
}

function Stack({
  ctx,
  c,
  at,
  row,
  justify,
  align,
}: {
  ctx: Ctx;
  c: Component;
  at: At;
  row: boolean;
  justify: string;
  align: string;
}) {
  const list = children(ctx, c, at);
  if (!list.length) return null;
  return (
    <view
      className={row ? styles.rowStack : styles.colStack}
      style={{
        ...(lookUp(JUSTIFY, justify)
          ? { justifyContent: lookUp(JUSTIFY, justify) }
          : {}),
        ...(lookUp(ALIGN, align) ? { alignItems: lookUp(ALIGN, align) } : {}),
      }}
    >
      {list.map((child, i) => (
        <view
          key={child.key}
          className={`${styles.cell} ${i ? (row ? styles.rowGap : styles.colGap) : ''}`}
          style={
            child.weight
              ? { flexGrow: child.weight, flexBasis: '0px' }
              : undefined
          }
        >
          {child.el}
        </view>
      ))}
    </view>
  );
}

function Tabs({ ctx, c, at }: { ctx: Ctx; c: Component; at: At }) {
  const [chosen, choose] = useState(0);
  const mine = useOwnBudget(ctx);
  const tabs = (Array.isArray(c.tabs) ? c.tabs : []).filter(
    (t): t is Record<string, unknown> => typeof t === 'object' && t !== null,
  );
  if (!tabs.length) return null;
  const i = Math.min(chosen, tabs.length - 1);
  const body = node(mine, tabs[i]?.child, at);
  return (
    <view className={styles.tabs}>
      <view className={styles.tabBar}>
        {tabs.map((t, j) => {
          const title = plainText(
            asText(resolve(t.title, ctx.surface.data, at.base, ctx.steps)),
          );
          return (
            <view
              key={j}
              className={`${styles.tab} ${j === i ? styles.tabOn : ''}`}
              accessibility-element
              accessibility-label={j === i ? `${title}、選択中` : title}
              accessibility-traits="button"
              bindtap={() => choose(j)}
            >
              <text
                className={`${styles.tabText} ${j === i ? '' : styles.muted}`}
              >
                {title}
              </text>
            </view>
          );
        })}
      </view>
      {body ? <view className={styles.tabBody}>{body}</view> : null}
    </view>
  );
}

// Opens in place, under what opens it. A button that opens it does only that: its own
// action is not sent.
function Modal({ ctx, c, at }: { ctx: Ctx; c: Component; at: At }) {
  const [open, setOpen] = useState(false);
  const mine = useOwnBudget(ctx);
  const toggle = () => setOpen(!open);
  const t = isId(c.trigger) ? ctx.surface.components.get(c.trigger) : undefined;
  const button = t?.component === 'Button' && !at.trail.includes(t.id);
  const trigger =
    t && button ? (
      <Button
        ctx={mine}
        c={t}
        at={{ ...at, depth: at.depth + 1, trail: [...at.trail, t.id] }}
        opens={toggle}
      />
    ) : (
      node(mine, c.trigger, at)
    );
  const content = open ? node(mine, c.content, at) : null;
  if (!trigger) return null;
  return (
    <view className={styles.colStack}>
      <view className={styles.cell} bindtap={button ? undefined : toggle}>
        {trigger}
      </view>
      {content ? (
        <view className={styles.sheet}>
          <view className={styles.sheetTop}>
            <view
              className={styles.sheetClose}
              accessibility-element
              accessibility-label="閉じる"
              accessibility-traits="button"
              bindtap={() => setOpen(false)}
            >
              <Icon name="close" size="xs" color="ink-muted" />
            </view>
          </view>
          {content}
        </view>
      ) : null}
    </view>
  );
}

function Button({
  ctx,
  c,
  at,
  opens,
}: {
  ctx: Ctx;
  c: Component;
  at: At;
  // It opens a modal (and works whatever she is doing).
  opens?: () => void;
}) {
  const variant = str(c.variant);
  const primary = variant === 'primary';
  const borderless = variant === 'borderless';
  // A shino-1 button that does something here: it works whatever she is doing; a reminder
  // only where the phone can ask first.
  const call = opens ? null : callOf(ctx.surface, c);
  const off = call
    ? call === 'remind' && !apps.canConfirm()
    : !opens && !ctx.can;
  const tone: Tone = off ? 'muted' : primary ? 'on-primary' : 'ink';
  const content = node(ctx, c.child, { ...at, tone });
  // An icon alone: its action's name, for the screen reader only.
  const words = labelOf(ctx.surface, c.child, at.base, ctx.steps);
  const label = words || actionName(c) || 'ボタン';
  const look = borderless
    ? styles.borderless
    : off
      ? styles.btnOff
      : primary
        ? styles.btnPrimary
        : styles.btnDefault;
  return (
    <view
      className={`${styles.btn} ${look}`}
      accessibility-element
      accessibility-label={off ? `${label}、無効` : label}
      accessibility-traits="button"
      bindtap={
        opens ??
        (off
          ? undefined
          : () => {
              // The surface as it is now: what was typed a moment ago is in it.
              const now = useSurfaces
                .getState()
                .surfaces.find((s) => s.id === ctx.surface.id);
              if (!now) return;
              const steps = now.ext ? freshSteps() : undefined;
              if (call) {
                const press = pressOf(now, c, at.base, steps);
                if (press?.kind === 'set') writeMany(now.id, press.writes);
                else if (press?.kind === 'remind')
                  void remindFrom(now.id, press.text, press.at);
                return;
              }
              const sent = actionOf(now, c, at.base, label, undefined, steps);
              if (sent) act(sent.text, sent.action);
            })
      }
    >
      {content ??
        (words ? <text className={TONE_CLASS[tone]}>{words}</text> : null)}
    </view>
  );
}

// Writes an input's value where it is bound; one that is bound nowhere keeps its own.
function useBound(ctx: Ctx, c: Component, at: At) {
  const path = boundPath(c.value, at.base);
  const [own, setOwn] = useState<unknown>(() =>
    resolve(c.value, ctx.surface.data, at.base, ctx.steps),
  );
  const value = path ? getAt(ctx.surface.data, path) : own;
  const set = (v: unknown) => {
    if (v === value) return;
    if (path) writeData(ctx.surface.id, path, v);
    else setOwn(v);
  };
  return [value, set] as const;
}

function Label({ text }: { text: string }) {
  return text ? <text className={styles.label}>{text}</text> : null;
}

const labelText = (ctx: Ctx, c: Component, at: At) =>
  plainText(asText(resolve(c.label, ctx.surface.data, at.base, ctx.steps)));

function Field({
  ctx,
  c,
  at,
  variant,
}: {
  ctx: Ctx;
  c: Component;
  at: At;
  variant: string;
}) {
  const input = useRef<NodesRef>(null);
  const [value, set] = useBound(ctx, c, at);
  const text = asText(value);
  // What the box holds: it is written only when the value changed from elsewhere.
  const held = useRef('');
  useEffect(() => {
    if (held.current === text) return;
    held.current = text;
    return writeInputSoon(input, text);
  }, [text]);
  // While it is typed in, the thread does not jump to its end (src/screens/talk/Thread).
  const focused = useRef(false);
  const focus = (on: boolean) => {
    focused.current = on;
    setSurfaceTyping(on);
  };
  useEffect(
    () => () => {
      if (focused.current) setSurfaceTyping(false);
    },
    [],
  );
  // The keyboard can go without a blur (the back key).
  useLynxGlobalEventListener('keyboardstatuschanged', (status: unknown) => {
    if (status === 'off' && focused.current) focus(false);
  });
  const long = variant === 'longText';
  const date = c.enableDate !== false;
  const time = c.enableTime === true;
  const label =
    labelText(ctx, c, at) ||
    (variant === 'dateTime' ? (time && !date ? '時刻' : '日付') : '');
  const placeholder =
    asText(resolve(c.placeholder, ctx.surface.data, at.base, ctx.steps)) ||
    (variant === 'dateTime'
      ? time && date
        ? 'YYYY-MM-DDTHH:MM'
        : time
          ? 'HH:MM'
          : 'YYYY-MM-DD'
      : '');
  const onInput = (e: { detail: { value: string } }) => {
    held.current = e.detail.value;
    set(e.detail.value);
  };
  return (
    <view className={styles.fieldBox}>
      <Label text={label} />
      <view className={styles.field}>
        {long ? (
          <textarea
            ref={input}
            className={styles.area}
            placeholder={placeholder}
            maxlength={2000}
            accessibility-label={label || placeholder}
            bindinput={onInput}
            bindfocus={() => focus(true)}
            bindblur={() => focus(false)}
          />
        ) : (
          <input
            ref={input}
            className={styles.input}
            type={
              variant === 'number'
                ? 'number'
                : variant === 'obscured'
                  ? 'password'
                  : 'text'
            }
            placeholder={placeholder}
            maxlength={variant === 'dateTime' ? 40 : 500}
            confirm-type="done"
            accessibility-label={label || placeholder}
            bindinput={onInput}
            bindfocus={() => focus(true)}
            bindblur={() => focus(false)}
          />
        )}
      </view>
    </view>
  );
}

function Box({ on, round }: { on: boolean; round: boolean }) {
  return (
    <view
      className={`${styles.box} ${round ? styles.round : ''} ${on ? styles.boxOn : ''}`}
    >
      {on ? <Icon name="check" size="mark" color="on-primary" /> : null}
    </view>
  );
}

function CheckBox({ ctx, c, at }: { ctx: Ctx; c: Component; at: At }) {
  const [value, set] = useBound(ctx, c, at);
  const on = asBool(value);
  const label = labelText(ctx, c, at);
  return (
    <view
      className={styles.check}
      accessibility-element
      accessibility-label={on ? `${label}、選択中` : label}
      accessibility-traits="button"
      bindtap={() => set(!on)}
    >
      <Box on={on} round={false} />
      <text className={styles.checkText}>{label}</text>
    </view>
  );
}

function ChoicePicker({ ctx, c, at }: { ctx: Ctx; c: Component; at: At }) {
  const [value, set] = useBound(ctx, c, at);
  const chosen = asTextList(value);
  const one = c.variant === 'mutuallyExclusive';
  const chips = c.displayStyle === 'chips';
  const options = (Array.isArray(c.options) ? c.options : [])
    .slice(0, MAX_ITEMS)
    .map((o) => {
      const v = typeof o === 'object' && o !== null ? o : {};
      const { label, value: val } = v as Record<string, unknown>;
      return {
        label: plainText(
          asText(resolve(label, ctx.surface.data, at.base, ctx.steps)),
        ),
        value: asText(val),
      };
    })
    .filter((o) => o.value !== '');
  const pick = (v: string) =>
    set(
      one
        ? [v]
        : chosen.includes(v)
          ? chosen.filter((x) => x !== v)
          : [...chosen, v],
    );
  return (
    <view className={styles.fieldBox}>
      <Label text={labelText(ctx, c, at)} />
      <view className={chips ? styles.chips : styles.colStack}>
        {options.map((o, i) => {
          const on = chosen.includes(o.value);
          return chips ? (
            <view
              key={i}
              className={`${styles.chip} ${on ? styles.chipOn : ''}`}
              accessibility-element
              accessibility-label={
                on ? `${o.label || o.value}、選択中` : o.label || o.value
              }
              accessibility-traits="button"
              bindtap={() => pick(o.value)}
            >
              {on ? <Icon name="check" size="xs" color="ink" /> : null}
              <text
                className={`${styles.chipText} ${on ? styles.afterIcon : ''}`}
              >
                {o.label || o.value}
              </text>
            </view>
          ) : (
            <view
              key={i}
              className={styles.check}
              accessibility-element
              accessibility-label={
                on ? `${o.label || o.value}、選択中` : o.label || o.value
              }
              accessibility-traits="button"
              bindtap={() => pick(o.value)}
            >
              <Box on={on} round={one} />
              <text className={styles.checkText}>{o.label || o.value}</text>
            </view>
          );
        })}
      </view>
    </view>
  );
}

function Slider({ ctx, c, at }: { ctx: Ctx; c: Component; at: At }) {
  const [value, set] = useBound(ctx, c, at);
  const data = (v: unknown, d: number) =>
    asNumber(resolve(v, ctx.surface.data, at.base, ctx.steps), d);
  const min = data(c.min, 0);
  const max = Math.max(data(c.max, 100), min + 1e-9);
  const span = max - min;
  const steps = data(c.steps, 0);
  // steps: how many steps from min to max.
  const step = steps >= 1 ? 1 / Math.round(steps) : undefined;
  const now = Math.min(max, Math.max(min, asNumber(value, min)));
  const shown = Math.round(now * 100) / 100;
  const label = labelText(ctx, c, at);
  return (
    <view className={styles.fieldBox} {...ownSwipe}>
      <view className={styles.sliderTop}>
        <text className={styles.label}>{label}</text>
        <text className={styles.sliderValue}>{String(shown)}</text>
      </view>
      <SliderRoot
        className={styles.slider}
        value={(now - min) / span}
        step={step}
        onValueChange={(v) => {
          const next = min + v * span;
          set(Math.round(next * 1e6) / 1e6);
        }}
      >
        <SliderTrack className={styles.track}>
          <SliderIndicator className={styles.indicator} />
          <SliderThumb className={styles.thumb} />
        </SliderTrack>
      </SliderRoot>
    </view>
  );
}

// --- A trust screen ------------------------------------------------------------------------

// The trust screen's surface (src/a2ui/trust.ts trustSurface), drawn by the same renderer with
// its slots beside it: 'root' (the note and the slots) scrolls; 'actions' stays under it.
export function TrustView({
  surface,
  draw,
}: {
  surface: Surface;
  draw: TrustDraw;
}) {
  const ctx: Ctx = {
    surface,
    can: true,
    budget: { left: BUDGET },
    trust: draw,
  };
  const at: At = { base: [], depth: 0, trail: [], tone: 'ink' };
  const root = node(ctx, 'root', at);
  const actions = node(ctx, 'actions', at);
  return (
    <view className={styles.trust}>
      <scroll-view scroll-orientation="vertical" className={styles.trustScroll}>
        {root}
        <view className={styles.trustEnd} />
      </scroll-view>
      {actions}
    </view>
  );
}

// A slot: its heading with the lock, in its own frame; each value on its own, never cut,
// isolated; the body in a frame of its own that scrolls.
function SlotView({ slot, said }: { slot: TrustSlot; said: string | null }) {
  const lines = said === null ? slot.lines : [said];
  const drawn = lines.map((line, i) => (
    <text key={i} className={styles.slotLine}>
      {isolate(line)}
    </text>
  ));
  return (
    <view
      className={styles.slot}
      accessibility-element
      accessibility-label={`${slot.heading}: ${lines.join(' ')}`}
    >
      <view className={styles.slotHead}>
        <Icon name="lock" size="xs" color="ink-muted" />
        <text className={styles.slotHeading}>{slot.heading}</text>
      </view>
      {slot.frame === 'scroll' ? (
        <scroll-view
          scroll-orientation="vertical"
          className={styles.slotScroll}
        >
          {drawn}
        </scroll-view>
      ) : (
        drawn
      )}
    </view>
  );
}

// The clerk's note: its own frame, faint, before the slots, isolated.
function NoteView({ note }: { note: string }) {
  return (
    <view
      className={styles.note}
      accessibility-element
      accessibility-label={`${TRUST_NOTE.frame}: ${note}`}
    >
      <text className={styles.noteHead}>{TRUST_NOTE.frame}</text>
      <text className={styles.noteText}>{isolate(note)}</text>
    </view>
  );
}

// The table's actions: its words, tones and places, nothing of a component's.
function ActionsView({ actions }: { actions: TrustDraw['actions'] }) {
  const placed = [
    ...actions.filter((a) => a.def.place === 'start'),
    ...actions.filter((a) => a.def.place !== 'start'),
  ];
  return (
    <view className={styles.trustBar}>
      {placed.map((a, i) => [
        i ? <view key={`gap${i}`} className={styles.trustGap} /> : null,
        <view
          key={a.def.action}
          className={`${styles.trustBtn} ${
            !a.on
              ? styles.btnOff
              : a.def.tone === 'strong'
                ? styles.btnPrimary
                : styles.btnDefault
          }`}
          accessibility-element
          accessibility-label={a.on ? a.label : `${a.label}、無効`}
          accessibility-traits="button"
          bindtap={a.on ? a.press : undefined}
        >
          <text
            className={`${styles.trustBtnText} ${
              a.on && a.def.tone === 'strong' ? styles.trustBtnStrong : ''
            }`}
          >
            {a.label}
          </text>
        </view>,
      ])}
    </view>
  );
}
