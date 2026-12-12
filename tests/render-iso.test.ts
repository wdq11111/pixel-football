// 规格 iso-pixel-v1.md 验收 2：投影。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { H, S, depth, project, screenDir, unproject } from '../src/render/iso';
import { PALETTE, hash, pal } from '../src/render/palette';

test('验收 2：投影再反投影误差 < 1e-9', () => {
  for (let i = 0; i < 20; i++) {
    const x = (hash(i, 1) / 2 ** 32 - 0.5) * 120, y = (hash(i, 2) / 2 ** 32 - 0.5) * 80;
    const p = project(x, y);
    const w = unproject(p.x, p.y);
    assert(Math.abs(w.x - x) < 1e-9 && Math.abs(w.y - y) < 1e-9, `${x},${y}`);
  }
});

test('验收 2：角旗与中点符合公式 sx=(x−y)S, sy=(x+y)S/2−zH', () => {
  assert.deepEqual(project(0, 0), { x: 0, y: 0 });
  for (const [x, y] of [[-52.5, -34], [52.5, -34], [52.5, 34], [-52.5, 34]]) {
    assert.deepEqual(project(x, y), { x: (x - y) * S, y: (x + y) * S / 2 });
  }
  assert.equal(project(0, 0, 2).y, -2 * H);
  // 远侧 = 屏幕上方
  assert(project(-52.5, -34).y < project(52.5, 34).y);
});

test('验收 2：同一屏幕列里越靠下的地面点深度键越大', () => {
  for (let sx = -500; sx <= 500; sx += 125) {
    let last = -Infinity;
    for (let sy = -300; sy <= 300; sy += 10) {
      const w = unproject(sx, sy);
      const d = depth(w.x, w.y);
      assert(d > last);
      last = d;
    }
  }
});

test('屏幕 8 方向：正下=2（面向镜头），正上=6', () => {
  assert.equal(screenDir(1, 1), 2);
  assert.equal(screenDir(-1, -1), 6);
  assert.equal(screenDir(1, -1), 0);
  assert.equal(screenDir(-1, 1), 4);
});

test('调色板 48 色，pal() 拒绝调色板外颜色', () => {
  assert.equal(PALETTE.length, 48);
  assert.equal(PALETTE[pal('#2e53d3')], '#2E53D3');
  assert.throws(() => pal('#123456'));
});
