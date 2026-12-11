// Lint for what Lynx renders differently from the web, run before anything reaches a device.
//
// 1. Properties Lynx does not know. Lynx's encoder (@lynx-js/tasm) carries every CSS
//    property it understands; a standard CSS property that is not in it is dropped
//    without a word (e.g. backdrop-filter, word-wrap).
// 2. Traps we have hit: an absolute box is not sized from left + right (or top + bottom);
//    font-weight does not pick a weight (each weight is its own family, ShinoRounded-<w>);
//    env() is deprecated; calc() in an inline style is not relied on.
//
// Usage: node scripts/lint-lynx.mjs   (exit 1 on errors)
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';

import knownCss from 'known-css-properties';
import postcss from 'postcss';

const root = join(import.meta.dirname, '..');
const require = createRequire(import.meta.url);

// Every NUL-delimited kebab-case word in the encoder: property names live in its string pool.
// The pool also holds other words, so this check is one-way: a property missing from it is
// certainly unknown to Lynx; one in it is not proven supported.
function lynxProperties() {
  const tasm = readFileSync(require.resolve('@lynx-js/tasm/lepus.js'));
  const words = new Set();
  let start = -1;
  for (let i = 0; i <= tasm.length; i++) {
    const c = tasm[i];
    const ok =
      c !== undefined &&
      ((c >= 97 && c <= 122) || c === 45 || (c >= 48 && c <= 57));
    if (ok) {
      if (start < 0) start = i;
    } else {
      if (
        start >= 0 &&
        c === 0 &&
        start > 0 &&
        tasm[start - 1] === 0 &&
        i - start >= 3
      ) {
        words.add(tasm.toString('latin1', start, i));
      }
      start = -1;
    }
  }
  return words;
}

const LYNX = lynxProperties();
// If the encoder's format changes, the pool would come back empty and every property would
// look unsupported: stop instead.
for (const must of [
  'display',
  'flex-direction',
  'border-radius',
  'linear-gradient',
]) {
  if (!LYNX.has(must)) {
    console.error(
      `lint-lynx: "${must}" is not in @lynx-js/tasm's string pool; its format changed.`,
    );
    process.exit(2);
  }
}
const STANDARD = new Set(knownCss.all);
// Lynx's own properties are fine; only standard ones missing from the encoder are flagged.
const unknownToLynx = (prop) =>
  STANDARD.has(prop) && !LYNX.has(prop) && !prop.startsWith('--');

function* files(dir, ext) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== '__tests__') yield* files(p, ext);
    } else if (ext.some((x) => e.name.endsWith(x))) yield p;
  }
}

const problems = [];
const report = (file, line, level, msg) =>
  problems.push({
    file: relative(root, file).replaceAll('\\', '/'),
    line,
    level,
    msg,
  });

for (const file of files(join(root, 'src'), ['.css'])) {
  if (file.endsWith('tokens.css')) continue;
  const ast = postcss.parse(readFileSync(file, 'utf8'), { from: file });
  ast.walkRules((rule) => {
    const decls = new Map();
    rule.walkDecls((d) => {
      decls.set(d.prop, d);
      const line = d.source?.start?.line ?? 0;
      if (unknownToLynx(d.prop))
        report(file, line, 'error', `Lynx does not know "${d.prop}" (dropped)`);
      if (d.prop === 'font-weight')
        report(
          file,
          line,
          'error',
          'font-weight does not pick a weight: use font-family "ShinoRounded-<weight>"',
        );
      if (/\benv\(/.test(d.value))
        report(file, line, 'error', 'env() is deprecated in Lynx');
      if (/!important/.test(d.important ? '!important' : ''))
        report(file, line, 'warn', '!important');
    });
    if (/::?(before|after|hover)\b/.test(rule.selector))
      report(
        file,
        rule.source?.start?.line ?? 0,
        'warn',
        `"${rule.selector}": pseudo-elements / :hover are not reliable in Lynx`,
      );
    if (decls.get('position')?.value === 'absolute') {
      const line = rule.source?.start?.line ?? 0;
      if (decls.has('left') && decls.has('right') && !decls.has('width'))
        report(
          file,
          line,
          'error',
          `"${rule.selector}": absolute with left + right but no width (Lynx does not stretch it)`,
        );
      if (decls.has('top') && decls.has('bottom') && !decls.has('height'))
        report(
          file,
          line,
          'error',
          `"${rule.selector}": absolute with top + bottom but no height (Lynx does not stretch it)`,
        );
    }
  });
}

// Inline styles in components: style={{ camelCase: ... }}.
for (const file of files(join(root, 'src'), ['.tsx'])) {
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/style=\{\{([\s\S]*?)\}\}/g)) {
    const line = text.slice(0, m.index).split('\n').length;
    const body = m[1];
    for (const k of body.matchAll(/(?:^|[,{\s])([a-zA-Z]+)\s*:/g)) {
      const prop = k[1].replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      if (unknownToLynx(prop))
        report(
          file,
          line,
          'error',
          `Lynx does not know "${prop}" (inline, dropped)`,
        );
    }
    if (/calc\(/.test(body))
      report(
        file,
        line,
        'warn',
        'calc() in an inline style: not relied on in Lynx',
      );
    if (/env\(/.test(body))
      report(file, line, 'error', 'env() is deprecated in Lynx');
  }
}

// JS the main thread's engine (Lepus) lacks: a component renders there too, and the page
// fails to load ("loadCard failed ... is not a function"). Add others as they are met.
const MAIN_THREAD_MISSING = [/\.replaceAll\(/];
for (const file of files(join(root, 'src'), ['.ts', '.tsx'])) {
  if (file.includes('__tests__')) continue;
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((text, i) => {
    for (const re of MAIN_THREAD_MISSING)
      if (re.test(text))
        report(
          file,
          i + 1,
          'error',
          `${re.source.replace(/\\/g, '')}: not in Lynx's main-thread engine (use split/join)`,
        );
  });
}

for (const p of problems)
  console.log(
    `${p.level === 'error' ? 'error' : 'warn '} ${p.file}:${p.line}  ${p.msg}`,
  );
const errors = problems.filter((p) => p.level === 'error').length;
console.log(
  `lint-lynx: ${LYNX.size} words in the Lynx encoder; ${errors} error(s), ${problems.length - errors} warning(s)`,
);
process.exit(errors > 0 ? 1 : 0);
