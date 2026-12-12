// 规格 iso-pixel-v1.md 验收 4：像素小人。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hairs, kits, lookFor, skins, slotColors } from '../src/render/kits';
import type { KitName } from '../src/render/kits';
import { rgb } from '../src/render/palette';
import { ANCHOR_Y, SPRITE_H, SPRITE_W, Slot, actionSpecs, actions, buildSheet } from '../src/render/sprites';

const sheet = buildSheet();
const expected = { idle: 2, run: 6, pass: 4, shoot: 5, tackle: 4, save: 4, celebrate: 4, fall: 3 };
const same = (a: Uint8Array, b: Uint8Array) => a.every((v, i) => v === b[i]);

test('验收 4：8 朝向 × 8 动作，帧数与规格表一致，没有像素被裁掉', () => {
  assert.deepEqual([...actions], Object.keys(expected));
  for (const a of actions) {
    assert.equal(actionSpecs[a].frames, expected[a]);
    assert.equal(sheet[a].length, 8);
    for (const frames of sheet[a]) {
      assert.equal(frames.length, expected[a]);
      for (const f of frames) {
        assert.equal(f.data.length, SPRITE_W * SPRITE_H);
        assert.equal(f.clipped, 0, `${a} 有像素超出画布`);
      }
    }
  }
});

test('验收 4：站地动作不悬空；外沿都是轮廓色', () => {
  for (const a of actions) for (const frames of sheet[a]) for (const f of frames) {
    let low = -1;
    for (let y = 0; y < SPRITE_H; y++) for (let x = 0; x < SPRITE_W; x++) {
      const s = f.data[y * SPRITE_W + x];
      if (!s) continue;
      low = y;
      const edge = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const nx = x + dx, ny = y + dy;
        return nx < 0 || ny < 0 || nx >= SPRITE_W || ny >= SPRITE_H || !f.data[ny * SPRITE_W + nx];
      });
      if (edge) assert.equal(s, Slot.Outline, `${a} 外沿 (${x},${y}) 不是轮廓色`);
    }
    // 站地动作不悬空：最低像素不高于锚点上一行（脚在镜头一侧时会比锚点更低，这是透视）
    if (a !== 'save' && a !== 'celebrate') assert(low >= ANCHOR_Y - 1, `${a} 最低行 ${low}`);
  }
});

test('验收 4：同一动作相邻帧不同；8 个朝向两两不同', () => {
  for (const a of actions) {
    for (const frames of sheet[a]) for (let i = 1; i < frames.length; i++) assert(!same(frames[i - 1].data, frames[i].data), `${a} 第 ${i} 帧与上一帧相同`);
    for (let d = 0; d < 8; d++) for (let e = d + 1; e < 8; e++) assert(!same(sheet[a][d][0].data, sheet[a][e][0].data), `${a} 朝向 ${d}/${e} 相同`);
  }
});

test('验收 4：四套球衣上色后只出现调色板颜色；蓝红上衣中间色差 > 150', () => {
  for (const kit of Object.keys(kits) as KitName[]) for (let skin = 0; skin < skins.length; skin++) for (let hair = 0; hair < hairs.length; hair++) {
    const map = slotColors({ kit, skin, hair });
    for (let s = 1; s < map.length; s++) assert(map[s] < 48, `${kit} 槽位 ${s}`);
  }
  const [a, b] = [slotColors(lookFor(0, false, 3))[Slot.ShirtM], slotColors(lookFor(1, false, 20))[Slot.ShirtM]].map(rgb);
  const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  assert(d > 150, `色差 ${d.toFixed(0)}`);
});

test('背对镜头的朝向记录背号位置，面向镜头的不记录', () => {
  assert(sheet.run[6][0].back && sheet.idle[5][0].back && sheet.idle[7][0].back);
  assert.equal(sheet.idle[2][0].back, null);
});
