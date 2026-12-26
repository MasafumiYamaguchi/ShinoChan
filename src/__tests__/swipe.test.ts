import type { TouchEvent } from '@lynx-js/types';
import { beforeEach, expect, rs, test } from '@rstest/core';

import { ownSwipe, swipeRight } from '../ui/swipeRight';

const touch = (...points: [number, number][]) =>
  ({
    touches: points.map(([pageX, pageY]) => ({ pageX, pageY })),
  }) as unknown as TouchEvent;

let opened = 0;
let on = swipeRight(() => {});
beforeEach(() => {
  opened = 0;
  on = swipeRight(() => {
    opened += 1;
  });
});
const drag = (...points: [number, number][]) => {
  const [first, ...rest] = points;
  on.bindtouchstart(touch(first as [number, number]));
  for (const p of rest) on.bindtouchmove(touch(p));
  on.bindtouchend();
};

test('a finger to the right opens the menu, once', () => {
  drag([40, 300], [60, 302], [100, 306], [160, 310], [240, 312]);
  expect(opened).toBe(1);
});

test('too short, to the left, down the list or slanted: not', () => {
  drag([40, 300], [60, 300], [90, 300]);
  drag([240, 300], [200, 300], [100, 300]);
  drag([40, 300], [42, 340], [140, 360]);
  drag([40, 300], [60, 312], [100, 345]);
  expect(opened).toBe(0);
});

test('two fingers, or a finger that rested first (selecting words): not', () => {
  on.bindtouchstart(touch([40, 300]));
  on.bindtouchmove(touch([60, 300], [200, 300]));
  on.bindtouchmove(touch([200, 300]));
  expect(opened).toBe(0);

  const now = rs.spyOn(Date, 'now').mockReturnValue(1_000);
  on.bindtouchstart(touch([40, 300]));
  now.mockReturnValue(1_600);
  on.bindtouchmove(touch([70, 300]));
  on.bindtouchmove(touch([200, 300]));
  now.mockRestore();
  expect(opened).toBe(0);
});

test('what moves sideways itself keeps its touch; the next touch is free', () => {
  ownSwipe.bindtouchstart();
  drag([40, 300], [60, 300], [200, 300]);
  expect(opened).toBe(0);
  drag([40, 300], [60, 300], [200, 300]);
  expect(opened).toBe(1);
});
