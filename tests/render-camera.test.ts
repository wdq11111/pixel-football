// 规格 iso-pixel-v1.md 验收 6：镜头。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Camera, fitZoom, maxZoom, visibleCenter } from '../src/render/camera';
import type { View } from '../src/render/camera';
import { presetDecks } from '../src/sim/cards';
import type { CardId } from '../src/sim/cards';
import { Match } from '../src/sim/match';

const ipad: View = { width: 1180, height: 820, top: 56, bottom: 160 };

test('验收 6：跟球时球在可见区中间 70% 的帧 ≥ 95%', () => {
  const m = new Match({ seed: 42, decks: [presetDecks.hard as CardId[], presetDecks.hard as CardId[]], coaches: ['hard', 'hard'] });
  const cam = new Camera(ipad);
  const c = visibleCenter(ipad);
  const halfW = ipad.width * 0.35, halfH = (ipad.height - ipad.top - ipad.bottom) * 0.35;
  let inside = 0, frames = 0;
  while (!m.finished) {
    m.step();
    const b = m.sim.state.ball;
    for (let f = 0; f < 3; f++) {
      cam.update(1 / 60, b);
      const p = cam.toScreen(b.x, b.y, b.z);
      frames++;
      if (Math.abs(p.x - c.x) <= halfW && Math.abs(p.y - c.y) <= halfH) inside++;
    }
  }
  const share = inside / frames;
  console.log(`跟球：${(share * 100).toFixed(1)}% 帧在中间 70%（${frames} 帧）`);
  assert(share >= 0.95);
});

test('验收 6：双指缩放时两指中点下的世界点不动（< 0.5 CSS 像素）', () => {
  const cam = new Camera(ipad);
  cam.x = 10; cam.y = -5;
  for (const [sx, sy, z] of [[300, 200, 4], [900, 600, 1.2], [100, 700, 99], [600, 400, 0.01]]) {
    const w = cam.toWorld(sx, sy);
    cam.zoomAt(sx, sy, z);
    const p = cam.toScreen(w.x, w.y);
    assert(Math.hypot(p.x - sx, p.y - sy) < 0.5, `${sx},${sy}`);
    assert(cam.zoom >= fitZoom(ipad) - 1e-12 && cam.zoom <= maxZoom(ipad) + 1e-12);
  }
  assert.equal(cam.mode, 'free');
});

test('验收 6：「全场」时球场四角都在可见区，再点回到跟球；自由模式 4 秒后恢复跟球', () => {
  for (const view of [ipad, { width: 844, height: 390, top: 44, bottom: 110 }]) {
    const cam = new Camera(view);
    cam.toggleFull();
    for (let i = 0; i < 300; i++) cam.update(1 / 60, { x: 40, y: 20, vx: 0, vy: 0 });
    for (const [x, y] of [[-52.5, -34], [52.5, -34], [52.5, 34], [-52.5, 34]]) {
      const p = cam.toScreen(x, y);
      assert(p.x >= 0 && p.x <= view.width && p.y >= view.top && p.y <= view.height - view.bottom, `${x},${y}`);
    }
    cam.toggleFull();
    assert.equal(cam.mode, 'follow');
    cam.pan(50, 0);
    assert.equal(cam.mode, 'free');
    for (let i = 0; i < 4 * 60 + 2; i++) cam.update(1 / 60, { x: 0, y: 0, vx: 0, vy: 0 });
    assert.equal(cam.mode, 'follow');
  }
});

test('关键时刻特写拉近，结束后回到原缩放', () => {
  const cam = new Camera(ipad);
  const base = cam.zoom;
  cam.highlight(30, 10, 2);
  for (let i = 0; i < 60; i++) cam.update(1 / 60, { x: 0, y: 0, vx: 0, vy: 0 });
  assert(cam.zoom > base * 1.3);
  for (let i = 0; i < 240; i++) cam.update(1 / 60, { x: 0, y: 0, vx: 0, vy: 0 });
  assert(Math.abs(cam.zoom - base) < base * 0.02);
});
