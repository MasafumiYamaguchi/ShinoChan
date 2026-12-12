// Compares what the app measured on a device (.probe/<scene>.json, from src/dev/probe.ts)
// with the design system's mocks (design/layout/<scene>.json, from design-layout.mjs).
//
// The phone and the mock differ in size (the mock is 360x760), so each element is
// compared by how it is anchored in the mock:
//   horizontally: both edges (within 60px of each side: spans the width) / centred /
//                 left edge / right edge, plus width
//   vertically:   as the scene's "anchor" in design/probe-map.json says (top edge by
//                 default; bottom edge, both edges, or centre), plus height
// Elements inside an overlay (drawer., sheet.) are compared the same way inside it (the
// overlay is the frame); the overlay itself by size, and one anchored 'bottom' (a bottom
// sheet) also by its distance from the bottom of the screen (the probe's rects include
// transforms).
//
// Usage: node scripts/compare-layout.mjs [scene ...] [--web] [--tol 2] [--strict]
//   Writes .probe/report.md too. --strict exits 1 on any difference.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const tolAt = args.indexOf('--tol');
const TOL = tolAt >= 0 ? Number(args[tolAt + 1]) : 2;
if (!Number.isFinite(TOL) || TOL < 0) {
  console.error('--tol needs a number of px, e.g. --tol 2');
  process.exit(2);
}
const strict = args.includes('--strict');
const only = args.filter(
  (a, i) => !a.startsWith('--') && args[i - 1] !== '--tol',
);

const map = JSON.parse(
  readFileSync(join(root, 'design', 'probe-map.json'), 'utf8'),
);
// --web: what scripts/web-shots.mjs measured in a browser instead.
const probeDir = join(
  root,
  '.probe',
  ...(args.includes('--web') ? ['web'] : []),
);
const round = (n) => Math.round(n * 10) / 10;

function load(path) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

// Device rects in dp. Lynx may report physical pixels: the root then matches pixelWidth.
function toDp(report) {
  const rootRect = report.rects.root;
  const s = report.screen;
  const px =
    rootRect &&
    s &&
    Math.abs(rootRect.w - s.pixelWidth) < 2 &&
    s.pixelRatio > 1;
  const k = px ? 1 / s.pixelRatio : 1;
  const rects = {};
  for (const [n, r] of Object.entries(report.rects))
    rects[n] = { x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k };
  return { rects, unit: px ? 'px→dp' : 'dp' };
}

const containerOf = (name) => {
  for (const [prefix, c] of Object.entries(map.relativeTo))
    if (name.startsWith(prefix) && name !== c) return c;
  return null;
};

// Named in anchor.centerX, or inside one that is.
function centredX(scene, name) {
  return (map.scenes[scene].anchor?.centerX ?? []).some(
    (n) => name === n || name.startsWith(`${n}.`),
  );
}

// The scene's vertical anchor for a name: the longest listed name that is it or its parent.
function anchorOf(scene, name) {
  let best = 'top';
  let len = -1;
  for (const [kind, names] of Object.entries(map.scenes[scene].anchor ?? {})) {
    if (kind === 'centerX' || kind === 'fluid' || kind === 'left') continue;
    for (const n of names) {
      // Inside an overlay, the overlay is the frame: its own anchor is not inherited.
      const inherits = !Object.values(map.relativeTo).includes(n);
      if (
        (name === n || (inherits && name.startsWith(`${n}.`))) &&
        n.length > len
      ) {
        best = kind;
        len = n.length;
      }
    }
  }
  return best;
}

function compareScene(scene) {
  const design = load(join(root, 'design', 'layout', `${scene}.json`));
  const device = load(join(probeDir, `${scene}.json`));
  if (!design)
    return { scene, error: 'no design layout (run scripts/design-layout.mjs)' };
  if (!device)
    return {
      scene,
      error:
        'not measured on the device yet (open this scene in the dev build)',
    };
  const { rects: app, unit } = toDp(device);
  if (!app.root)
    return {
      scene,
      error: 'the device report has no "root" rect (is App probed?)',
    };
  const W = app.root.w;
  const H = app.root.h;
  // The status area is the host's (the app has a placeholder until the host passes the
  // safe area): measure the screen from below it on both sides, and report it apart.
  const STATUS = map.statusBar ?? 44;
  const appStatus =
    app.top && design.rects.top
      ? app.top.y - (design.rects.top.y - STATUS)
      : STATUS;
  const screen = {
    mock: { x: 0, y: STATUS, w: design.phone.w, h: design.phone.h - STATUS },
    app: { x: 0, y: appStatus, w: W, h: H - appStatus },
  };
  const diffs = [];
  const missing = [];
  // anchor.fluid: widths that follow the screen (a % max-width, flex: 1 tiles).
  const fluid = new Set(map.scenes[scene].anchor?.fluid ?? []);
  // anchor.left: held at the left edge only (e.g. her bubble, whose right edge follows
  // its % max-width and the words).
  const leftOnly = new Set(map.scenes[scene].anchor?.left ?? []);
  const add = (name, what, want, got) => {
    if (what === 'width' && fluid.has(name)) return;
    const d = got - want;
    if (Math.abs(d) > TOL)
      diffs.push({
        name,
        what,
        design: round(want),
        app: round(got),
        diff: round(d),
      });
  };
  const containers = new Set(Object.values(map.relativeTo));

  for (const [name, m] of Object.entries(design.rects)) {
    const a = app[name];
    if (!a) {
      missing.push(name);
      continue;
    }
    const v = anchorOf(scene, name);
    if (containers.has(name)) {
      // An overlay is placed by a transform, which layout does not report: compare its
      // size, as "how much smaller than the screen" where it follows the screen.
      const spansX = m.x <= 24 && design.phone.w - m.x - m.w <= 24;
      if (spansX)
        add(name, 'width short of the screen', design.phone.w - m.w, W - a.w);
      else add(name, 'width', m.w, a.w);
      // A bottom sheet: also where it sits (its content box, measured inside the surface).
      if (v === 'bottom')
        add(name, 'bottom inset', design.phone.h - m.y - m.h, H - a.y - a.h);
      if (v === 'stretch')
        add(name, 'height short of the screen', design.phone.h - m.h, H - a.h);
      else add(name, 'height', m.h, a.h);
      continue;
    }
    // The frame the element is placed in: its overlay, or the screen.
    const c = containerOf(name);
    let frame = screen;
    let where = '';
    if (c) {
      if (!design.rects[c] || !app[c]) {
        diffs.push({
          name,
          what: `its container "${c}" was not measured`,
          design: 0,
          app: 0,
          diff: 0,
        });
        continue;
      }
      frame = { mock: design.rects[c], app: app[c] };
      where = ` in ${c}`;
    }
    const F = frame.mock;
    const G = frame.app;
    // Horizontal. (anchor.centerX: in a centred group, so placed from the centre.)
    const ml = m.x - F.x;
    const mr = F.x + F.w - m.x - m.w;
    const al = a.x - G.x;
    const ar = G.x + G.w - a.x - a.w;
    if (centredX(scene, name)) {
      add(
        name,
        `offset from centre (x)${where}`,
        ml + m.w / 2 - F.w / 2,
        al + a.w / 2 - G.w / 2,
      );
      add(name, 'width', m.w, a.w);
    } else if (leftOnly.has(name)) {
      add(name, `left inset${where}`, ml, al);
      add(name, 'width', m.w, a.w);
    } else if (ml <= 60 && mr <= 60) {
      add(name, `left inset${where}`, ml, al);
      add(name, `right inset${where}`, mr, ar);
    } else if (Math.abs(ml - mr) <= 2) {
      add(
        name,
        `offset from centre (x)${where}`,
        ml + m.w / 2 - F.w / 2,
        al + a.w / 2 - G.w / 2,
      );
      add(name, 'width', m.w, a.w);
    } else if (ml < mr) {
      add(name, `left inset${where}`, ml, al);
      add(name, 'width', m.w, a.w);
    } else {
      add(name, `right inset${where}`, mr, ar);
      add(name, 'width', m.w, a.w);
    }
    // Vertical.
    const mt = m.y - F.y;
    const mb = F.y + F.h - m.y - m.h;
    const at = a.y - G.y;
    const ab = G.y + G.h - a.y - a.h;
    if (v === 'middle') {
      add(
        name,
        `offset from centre (y)${where}`,
        mt + m.h / 2 - F.h / 2,
        at + a.h / 2 - G.h / 2,
      );
    } else if (v === 'bottom') {
      add(name, `bottom inset${where}`, mb, ab);
    } else if (v === 'stretch') {
      add(name, `top${where}`, mt, at);
      add(name, `bottom inset${where}`, mb, ab);
    } else {
      add(name, `top${where}`, mt, at);
    }
    if (v !== 'stretch') add(name, 'height', m.h, a.h);
  }
  return {
    scene,
    unit,
    size: `${round(W)}x${round(H)}`,
    measuredAt: device.at,
    status: {
      design: STATUS,
      app: round(appStatus),
      assumed: !(app.top && design.rects.top),
    },
    diffs,
    missing,
  };
}

// Scenes with no mock of their own, where a run of elements must keep the spacing the
// mock shows between two of them (probe-map "rhythm": a longer chat keeps the gap
// between messages that the opening one has).
function compareRhythm(scene) {
  const spec = map.rhythm[scene];
  const device = load(join(probeDir, `${scene}.json`));
  if (!device) return { scene, error: `no measurement (.probe/${scene}.json)` };
  const [likeScene, a, b] = spec.like;
  const design = load(join(root, 'design', 'layout', `${likeScene}.json`));
  const da = design?.rects[a];
  const db = design?.rects[b];
  if (!da || !db)
    return { scene, error: `${a} / ${b} not in the ${likeScene} mock` };
  const want = round(db.y - da.y - da.h);
  const present = spec.names.filter((n) => device.rects[n]);
  const missing = spec.names.filter((n) => !device.rects[n]);
  const diffs = [];
  for (let i = 1; i < present.length; i++) {
    const p = device.rects[present[i - 1]];
    const q = device.rects[present[i]];
    const gap = round(q.y - p.y - p.h);
    if (Math.abs(gap - want) > TOL)
      diffs.push({
        name: `${present[i - 1]} → ${present[i]}`,
        what: 'gap',
        design: want,
        app: gap,
        diff: round(gap - want),
      });
  }
  const r = device.rects.root;
  return {
    scene,
    size: r ? `${round(r.w)}x${round(r.h)}` : '?',
    unit: device.unit ?? 'dp',
    measuredAt: device.at,
    rhythm: `${present.length} element(s), gap like ${likeScene} ${a} → ${b}: ${want}`,
    diffs,
    missing,
  };
}

const rhythmScenes = Object.keys(map.rhythm ?? {});
const scenes = only.length
  ? only.filter((s) => s in map.scenes)
  : Object.keys(map.scenes);
const results = [
  ...scenes.map(compareScene),
  ...(only.length
    ? only.filter((s) => rhythmScenes.includes(s))
    : rhythmScenes
  ).map(compareRhythm),
];
const extra = existsSync(probeDir)
  ? readdirSync(probeDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -5))
      .filter((s) => !(s in map.scenes) && !rhythmScenes.includes(s))
  : [];

const lines = [`# Layout vs design (tolerance ${TOL}px)`, ''];
let total = 0;
for (const r of results) {
  if (r.error) {
    lines.push(`## ${r.scene}: ${r.error}`, '');
    continue;
  }
  total += r.diffs.length;
  const when = new Date(r.measuredAt).toLocaleString('ja-JP');
  const about = r.rhythm
    ? r.rhythm
    : `status area ${r.status.app}${r.status.assumed ? ' (assumed)' : ''} vs design ${r.status.design}`;
  lines.push(
    `## ${r.scene}: ${r.diffs.length} difference(s)  (device ${r.size} ${r.unit}, ${about}, measured ${when})`,
  );
  for (const d of r.diffs)
    lines.push(
      `- ${d.name} ${d.what}: design ${d.design}, app ${d.app} (${d.diff > 0 ? '+' : ''}${d.diff})`,
    );
  if (r.missing.length)
    lines.push(`- not measured in the app: ${r.missing.join(', ')}`);
  lines.push('');
}
if (extra.length)
  lines.push(`Measured but no mock to compare: ${extra.join(', ')}`, '');
const text = lines.join('\n');
console.log(text);
if (existsSync(probeDir)) writeFileSync(join(probeDir, 'report.md'), text);
process.exit(strict && total > 0 ? 1 : 0);
