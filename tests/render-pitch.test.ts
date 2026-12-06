// 规格 iso-pixel-v1.md 验收 3：球场位图。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { project } from '../src/render/iso';
import { TRANSPARENT } from '../src/render/palette';
import { C, buildPitch, pitchFrame } from '../src/render/pitch';
import type { Layer } from '../src/render/pitch';

const { back, front } = buildPitch();
const at = (l: Layer, x: number, y: number, z = 0) => {
  const p = project(x, y, z);
  return l.data[(Math.round(p.y) - l.oy) * l.width + Math.round(p.x) - l.ox];
};
const mode = (l: Layer, x: number, y: number) => {
  const p = project(x, y);
  const count = new Map<number, number>();
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const c = l.data[(Math.round(p.y) + dy - l.oy) * l.width + Math.round(p.x) + dx - l.ox];
    count.set(c, (count.get(c) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1])[0][0];
};

test('验收 3：尺寸正确、只用调色板颜色、背景层铺满', () => {
  const f = pitchFrame();
  for (const l of [back, front]) {
    assert.equal(l.width, f.width); assert.equal(l.height, f.height);
    assert.equal(l.data.length, f.width * f.height);
    assert(l.data.every(c => c < 48 || c === TRANSPARENT));
  }
  assert(back.data.every(c => c !== TRANSPARENT), '背景层没有透明像素');
  assert(front.data.some(c => c !== TRANSPARENT) && front.data.filter(c => c !== TRANSPARENT).length < front.data.length * 0.1);
});

test('验收 3：中点、点球点、四个角、中线两端是白线色', () => {
  const white = new Set([C.line, C.lineShade]);
  for (const [x, y] of [[0, 0], [-41.5, 0], [41.5, 0], [-52.5, -34], [52.5, -34], [52.5, 34], [-52.5, 34], [0, -34], [0, 34]]) {
    assert(white.has(at(back, x, y)), `${x},${y}`);
  }
});

test('验收 3：12 条修剪条纹交替', () => {
  const colors = [];
  for (let i = 0; i < 12; i++) colors.push(mode(back, -52.5 + 8.75 * (i + 0.5), 10));
  for (let i = 0; i < 12; i++) assert.equal(colors[i], i % 2 ? C.stripeB : C.stripeA, `第 ${i + 1} 条`);
});

test('验收 3：远侧有看台、近侧没有；远侧边线内 3 米在阴影里、近侧不在', () => {
  const standColors = new Set([C.seat, C.seatDark, C.concrete, C.concreteEdge, C.concreteDark, C.wall, C.wallTop]);
  let farStand = 0;
  for (let y = -42; y >= -52; y -= 0.5) if (standColors.has(at(back, 0, y, 4)) || at(back, 0, y, 4) !== C.void) farStand++;
  // 远侧看台上能看到座位/观众色
  let seats = 0;
  for (let y = -42; y >= -52; y -= 0.25) if ([C.seat, C.seatDark].includes(at(back, 0, y, 4))) seats++;
  assert(seats > 3, '远侧看台有座位');
  assert(farStand > 15, '远侧边线外有看台');
  assert.notEqual(at(back, -62, 0, 4), C.void, '远侧球门后有看台');
  for (const [x, y] of [[0, 40.5], [58.5, 0], [20, 40], [59, 10]]) {
    const c = at(back, x, y);
    assert(![C.seat, C.seatDark, C.wall, C.wallTop, C.concreteEdge].includes(c), `近侧 ${x},${y} 没有看台`);
    assert(c === C.track || c === C.trackDot, `近侧 ${x},${y} 是跑道`);
  }
  assert([C.shadeA, C.shadeB].includes(mode(back, 10, -31)), '远侧边线内 3 米在阴影里');
  assert([C.stripeA, C.stripeB].includes(mode(back, 10, 31)), '近侧边线内 3 米不在阴影里');
  assert([C.shadeA, C.shadeB].includes(mode(back, -50, 5)), '远侧底线内 2 米在阴影里');
});

test('验收 3：近侧球门、广告牌在前景层；远侧球门在背景层', () => {
  assert.notEqual(at(front, 52.5, 3.66, 1.2), TRANSPARENT, '近侧门柱');
  assert.notEqual(at(front, 52.5, 3.66, 1.2), undefined);
  assert.equal(at(back, -52.5, 3.66, 1.2), C.post, '远侧门柱');
  assert.notEqual(at(front, 0, 39, 0.45), TRANSPARENT, '近侧广告牌');
  assert.equal(at(front, 0, 0), TRANSPARENT, '球场中间前景透明');
});
