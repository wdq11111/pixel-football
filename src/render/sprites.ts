// 代码生成像素小人（规格 iso-pixel-v1.md D 节）：3D 火柴骨架 → 8 个屏幕朝向 → 40×40 槽位位图。
// 输出的是「槽位」（球衣亮/中/暗等），绘制前由 kits.ts 映射成调色板颜色。
import { unproject } from './iso';

export const SPRITE_W = 40, SPRITE_H = 40, ANCHOR_X = 20, ANCHOR_Y = 31;
export const enum Slot {
  None = 0, Outline, ShirtL, ShirtM, ShirtD, ShortsL, ShortsD, Socks, SkinL, SkinD, Hair, Shoe, Eye,
}
export const SLOT_COUNT = 13;

export const actions = ['idle', 'run', 'pass', 'shoot', 'tackle', 'save', 'celebrate', 'fall'] as const;
export type Action = typeof actions[number];
export interface ActionSpec { frames: number; ticks: number; loop: boolean }
/** 每个动作的帧数与每帧时长（模拟 tick）。run 的 ticks 不用：按跑过的距离推进（RUN_STRIDE 米一帧）。 */
export const actionSpecs: Record<Action, ActionSpec> = {
  idle: { frames: 2, ticks: 10, loop: true },
  run: { frames: 6, ticks: 2, loop: true },
  pass: { frames: 4, ticks: 2, loop: false },
  shoot: { frames: 5, ticks: 2, loop: false },
  tackle: { frames: 4, ticks: 3, loop: false },
  save: { frames: 4, ticks: 4, loop: false },
  celebrate: { frames: 4, ticks: 6, loop: true },
  fall: { frames: 3, ticks: 5, loop: false },
};
export const RUN_STRIDE = 0.45;

interface Limb { swing: number; bend: number; abduct?: number }
interface Pose { lean: number; roll: number; pelvis: number; legs: [Limb, Limb]; arms: [Limb, Limb]; spread?: number; shift?: [number, number] } // shift = 骨盆在 (前, 右) 方向的平移

const PI = Math.PI;
const pose = (p: Partial<Pose>): Pose => ({
  lean: 0, roll: 0, pelvis: 10,
  legs: [{ swing: 0, bend: 0 }, { swing: 0, bend: 0 }],
  arms: [{ swing: 0, bend: 0.2, abduct: 0.15 }, { swing: 0, bend: 0.2, abduct: 0.15 }], ...p,
});

/** 关节角度表。腿/手臂下标 0 = 左，1 = 右。swing > 0 向前；bend 为膝/肘弯曲；abduct 为侧举。 */
function poseFor(action: Action, f: number): Pose {
  switch (action) {
    case 'idle': return pose({
      spread: 0.6, legs: [{ swing: 0.05, bend: f ? 0.35 : 0.05 }, { swing: -0.05, bend: f ? 0.35 : 0.05 }],
      arms: [{ swing: 0, bend: 0.2, abduct: f ? 0.25 : 0.15 }, { swing: 0, bend: 0.2, abduct: f ? 0.25 : 0.15 }],
    });
    case 'run': {
      const p = f / 6 * 2 * PI;
      const s = 0.75 * Math.sin(p);
      const leg = (sw: number, ph: number): Limb => ({ swing: sw, bend: 0.2 + 1.1 * Math.max(0, -Math.sin(ph)) + 0.25 * Math.max(0, Math.cos(ph)) });
      return pose({
        lean: 0.28, pelvis: 9.6 - 0.9 * Math.abs(Math.cos(p)),
        legs: [leg(s, p), leg(-s, p + PI)],
        arms: [{ swing: -0.9 * s, bend: 1.4, abduct: 0.15 }, { swing: 0.9 * s, bend: 1.4, abduct: 0.15 }],
      });
    }
    case 'pass': {
      const k = [[-0.7, 1.1], [0.1, 0.5], [0.75, 0.1], [0.35, 0.3]][f];
      return pose({
        lean: 0.12, pelvis: 9.6, legs: [{ swing: -0.15, bend: 0.3 }, { swing: k[0], bend: k[1] }],
        arms: [{ swing: 0.4, bend: 0.5, abduct: 0.55 }, { swing: -0.3, bend: 0.4, abduct: 0.45 }],
      });
    }
    case 'shoot': {
      const k = [[-1.0, 1.4, -0.1], [-0.4, 0.9, 0], [0.8, 0.15, 0.2], [1.25, 0, 0.25], [0.5, 0.3, 0.15]][f];
      return pose({
        lean: k[2], pelvis: f === 3 ? 10.4 : 9.6, legs: [{ swing: -0.2, bend: 0.35 }, { swing: k[0], bend: k[1] }],
        arms: [{ swing: 0.7, bend: 0.4, abduct: 0.9 }, { swing: -0.5, bend: 0.3, abduct: 0.8 }],
      });
    }
    case 'tackle': {
      const k = [[-0.35, 8, 0.8], [-0.9, 4.5, 1.35], [-0.95, 4, 1.45], [-0.55, 6, 1.0]][f];
      return pose({
        lean: k[0], pelvis: k[1],
        legs: [{ swing: 0.5, bend: 1.9 }, { swing: k[2], bend: 0 }],
        arms: [{ swing: -0.6, bend: 0.3, abduct: 0.9 }, { swing: -0.4, bend: 0.3, abduct: 0.7 }],
      });
    }
    case 'save': { // 向身体右侧扑；左扑由绘制时水平镜像得到
      const k = [[0.35, 8.5, 2.2], [1.0, 11, 2.9], [1.35, 9, 3.0], [1.5, 3.5, 3.0]][f];
      return pose({
        roll: k[0], pelvis: k[1], lean: 0.1, shift: [0, -[0, 1, 3, 5][f]],
        legs: [{ swing: 0.1, bend: f ? 0.2 : 0.8 }, { swing: 0.05, bend: f ? 0.1 : 0.8 }],
        arms: [{ swing: 0.3, bend: 0.1, abduct: k[2] }, { swing: 0.3, bend: 0.1, abduct: k[2] }],
      });
    }
    case 'celebrate': {
      const jump = [0, 2, 3, 1][f];
      return pose({
        pelvis: 10 + jump - (f === 0 ? 0.8 : 0), legs: [{ swing: 0.1, bend: f ? 0.2 : 0.7 }, { swing: -0.1, bend: f ? 0.3 : 0.7 }],
        arms: [{ swing: 0.15, bend: 0.25, abduct: 2.6 + 0.15 * (f & 1) }, { swing: 0.15, bend: 0.25, abduct: 2.6 + 0.15 * (f & 1) }],
      });
    }
    case 'fall': {
      const k = [[0.55, 9], [1.15, 6], [1.52, 2.2]][f];
      return pose({
        lean: k[0], pelvis: k[1], shift: [-[0, 4, 7][f], 0], legs: [{ swing: -0.25, bend: 0.3 }, { swing: -0.4, bend: 0.5 }],
        arms: [{ swing: 1.2 + f * 0.5, bend: 0.3, abduct: 0.4 }, { swing: 1.0 + f * 0.6, bend: 0.3, abduct: 0.4 }],
      });
    }
  }
}

type V = [number, number, number]; // 本地 (前, 右, 上)
const add = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mix = (a: V, ka: number, b: V, kb: number, c?: V, kc = 0): V =>
  [a[0] * ka + b[0] * kb + (c ? c[0] * kc : 0), a[1] * ka + b[1] * kb + (c ? c[1] * kc : 0), a[2] * ka + b[2] * kb + (c ? c[2] * kc : 0)];

/** 屏幕方向 d（0 = 右，2 = 下/面向镜头，6 = 上/背对）→ 世界朝向单位向量。 */
export function dirHeading(d: number): [number, number] {
  const a = d * PI / 4;
  const w = unproject(Math.cos(a), Math.sin(a));
  const n = Math.hypot(w.x, w.y);
  return [w.x / n, w.y / n];
}

export interface Frame {
  data: Uint8Array;               // SPRITE_W × SPRITE_H 槽位
  back: { x: number; y: number } | null; // 背号位置（背对镜头时）
  clipped: number;                // 超出画布 被裁掉的像素数（生成检查用，应为 0）
}

const PAD = 12;
class Canvas {
  w = SPRITE_W + PAD * 2; h = SPRITE_H + PAD * 2;
  data = new Uint8Array(this.w * this.h);
  set(x: number, y: number, s: number) {
    x = Math.round(x) + PAD; y = Math.round(y) + PAD;
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.data[y * this.w + x] = s;
  }
  get(x: number, y: number) {
    x += PAD; y += PAD;
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.data[y * this.w + x] : Slot.None;
  }
  line(a: { x: number; y: number }, b: { x: number; y: number }, s: number, bw: number, bh: number) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) * 2));
    for (let i = 0; i <= n; i++) {
      const x = Math.round(a.x + (b.x - a.x) * i / n - (bw - 1) / 2), y = Math.round(a.y + (b.y - a.y) * i / n - (bh - 1) / 2);
      for (let dy = 0; dy < bh; dy++) for (let dx = 0; dx < bw; dx++) this.set(x + dx, y + dy, s);
    }
  }
  poly(pts: { x: number; y: number }[], color: (x: number, y: number) => number) {
    const hull = convexHull(pts);
    const ys = hull.map(p => p.y);
    for (let py = Math.floor(Math.min(...ys)); py <= Math.ceil(Math.max(...ys)); py++) {
      const yc = py + 0.5;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < hull.length; i++) {
        const a = hull[i], b = hull[(i + 1) % hull.length];
        if ((a.y <= yc && b.y > yc) || (b.y <= yc && a.y > yc)) {
          const x = a.x + (yc - a.y) * (b.x - a.x) / (b.y - a.y);
          lo = Math.min(lo, x); hi = Math.max(hi, x);
        }
      }
      for (let px = Math.ceil(lo - 0.5); px <= Math.floor(hi - 0.5); px++) this.set(px, py, color(px, py));
    }
  }
}
function convexHull(points: { x: number; y: number }[]) {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: typeof p[0], a: typeof p[0], b: typeof p[0]) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: typeof p = [], upper: typeof p = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of [...p].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** 生成一帧。 */
export function renderFrame(action: Action, dir: number, frame: number): Frame {
  const P = poseFor(action, frame);
  const [hx, hy] = dirHeading(dir);
  // 本地 → 屏幕：前 = 朝向，右 = 朝向顺时针 90°（世界坐标里 (−hy, hx) 指向身体右侧）
  const toScreen = (v: V) => {
    const wx = v[0] * hx - v[1] * hy, wy = v[0] * hy + v[1] * hx;
    const k = Math.SQRT1_2;
    return { x: ANCHOR_X + (wx - wy) * k, y: ANCHOR_Y + (wx + wy) * k / 2 - v[2], depth: wx + wy };
  };
  // 躯干坐标系：先前倾（lean）再侧倾（roll）
  const cl = Math.cos(P.lean), sl = Math.sin(P.lean), cr = Math.cos(P.roll), sr = Math.sin(P.roll);
  let F: V = [cl, 0, -sl], U: V = [sl, 0, cl], R: V = [0, 1, 0];
  const U2 = mix(U, cr, R, sr), R2 = mix(R, cr, U, -sr);
  U = U2; R = R2;
  const pelvis: V = [P.shift?.[0] ?? 0, P.shift?.[1] ?? 0, P.pelvis];
  {
    // 落地修正：最低关节低于地面就整体抬高（腾空动作不往下拉）
    let low = Infinity;
    for (const i of [0, 1]) {
      const side = i ? 1 : -1, L = P.legs[i];
      const ld = (s: number): V => mix(F, Math.sin(s), U, -Math.cos(s) * Math.cos((P.spread ?? 0) * 0.1), R, side * Math.cos(s) * Math.sin((P.spread ?? 0) * 0.1));
      const hip = add(pelvis, R, side * 1.9);
      const knee = add(hip, ld(L.swing), 4.6);
      const ankle = add(knee, ld(L.swing - L.bend), 4.6);
      low = Math.min(low, knee[2], ankle[2] - 0.4, hip[2] - 1, pelvis[2] - 1);
    }
    low = Math.min(low, pelvis[2] + U[2] * 10.6 - 2.5); // 头
    if (low < 0 || !(action === 'save' || action === 'celebrate')) pelvis[2] -= low;
  }
  const chest = add(pelvis, U, 7);
  const neck = add(pelvis, U, 8.2);
  const head = add(pelvis, U, 10.6);
  const limbDir = (s: number, a: number, side: number): V =>
    mix(F, Math.sin(s), U, -Math.cos(s) * Math.cos(a), R, side * Math.cos(s) * Math.sin(a));

  type Part = { depth: number; draw: (c: Canvas) => void };
  const parts: Part[] = [];
  const spread = P.spread ?? 0;
  for (const i of [0, 1]) {
    const side = i ? 1 : -1;
    const near = (j: V) => toScreen(j).depth;
    // 腿
    const L = P.legs[i];
    const hip = add(pelvis, R, side * 1.9);
    const knee = add(hip, limbDir(L.swing, spread * 0.1, side), 4.6);
    const ankle = add(knee, limbDir(L.swing - L.bend, spread * 0.1, side), 4.6);
    const toe = add(add(ankle, F, 1.6), U, -0.4);
    const legDepth = (near(hip) + near(ankle)) / 2;
    parts.push({ depth: legDepth, draw: c => {
      const far = legDepth < toScreen(pelvis).depth;
      const h = toScreen(hip), k = toScreen(knee), a = toScreen(ankle), t = toScreen(toe);
      const mid = { x: (h.x + k.x) / 2, y: (h.y + k.y) / 2 };
      c.line(h, mid, far ? Slot.ShortsD : Slot.ShortsL, 2, 2);
      c.line(mid, k, far ? Slot.SkinD : Slot.SkinL, 2, 2);
      c.line(k, a, Slot.Socks, 2, 2);
      c.line(a, t, Slot.Shoe, 2, 1);
    } });
    // 手臂
    const A = P.arms[i];
    const shoulder = add(chest, R, side * 3.3);
    const elbow = add(shoulder, limbDir(A.swing, A.abduct ?? 0, side), 3.8);
    const hand = add(elbow, limbDir(A.swing + A.bend, A.abduct ?? 0, side), 3.4);
    const armDepth = (near(shoulder) + near(hand)) / 2 + 0.3;
    parts.push({ depth: armDepth, draw: c => {
      const far = armDepth < toScreen(chest).depth;
      const s = toScreen(shoulder), e = toScreen(elbow), h = toScreen(hand);
      c.line(s, e, far ? Slot.ShirtD : Slot.ShirtM, 2, 2);
      c.line(e, h, far ? Slot.SkinD : Slot.SkinL, 2, 1);
      c.set(h.x, h.y, far ? Slot.SkinD : Slot.SkinL);
    } });
  }
  // 躯干：肩、髋各四个角
  const torsoPts = [-1, 1].flatMap(sf => [-1, 1].flatMap(sr2 => [
    add(add(chest, R, sr2 * 3.2), F, sf * 1.1), add(add(pelvis, R, sr2 * 2.2), F, sf * 0.9),
  ]));
  const torsoDepth = toScreen(add(pelvis, U, 3.5)).depth;
  const facingAway = Math.sin(dir * PI / 4) < -0.1; // 屏幕朝上的 3 个方向
  let back: Frame['back'] = null;
  parts.push({ depth: torsoDepth, draw: c => {
    const pts = torsoPts.map(toScreen);
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const top = Math.min(...pts.map(p => p.y));
    const pv = toScreen(pelvis), ch = toScreen(chest);
    c.poly(pts, (x, y) => {
      // 靠近髋部的一截是短裤
      const t = ((y + 0.5) - ch.y) / ((pv.y - ch.y) || 1);
      if (t > 0.82 && Math.abs(P.roll) < 0.6 && Math.abs(P.lean) < 0.7) return Slot.ShortsL;
      if (y < top + 1) return Slot.ShirtL;
      if (x + 0.5 < cx - 1.2) return Slot.ShirtL;
      if (x + 0.5 > cx + 1.5) return Slot.ShirtD;
      return Slot.ShirtM;
    });
    if (facingAway && Math.abs(P.lean) < 0.6 && Math.abs(P.roll) < 0.6) {
      back = { x: Math.round(cx) - ANCHOR_X, y: Math.round(ch.y + 1) - ANCHOR_Y };
    }
  } });
  // 头（最后画）
  parts.push({ depth: Infinity, draw: c => {
    const h = toScreen(head), n = toScreen(neck);
    c.line(n, { x: n.x, y: n.y + 0.5 }, Slot.SkinD, 2, 1);
    const fx = Math.cos(dir * PI / 4), fy = Math.sin(dir * PI / 4);
    for (let y = Math.floor(h.y - 3); y <= Math.ceil(h.y + 3); y++) {
      for (let x = Math.floor(h.x - 3); x <= Math.ceil(h.x + 3); x++) {
        const dx = x + 0.5 - h.x, dy = y + 0.5 - h.y;
        if (dx * dx / 6.6 + dy * dy / 7.4 > 1) continue;
        let s = dx > 0.8 ? Slot.SkinD : Slot.SkinL;
        if (dy < -1.0 || dx * fx + dy * fy * 1.5 < -0.9) s = Slot.Hair;
        c.set(x, y, s);
      }
    }
    if (!facingAway && Math.abs(P.roll) < 0.6) { // 眼睛
      const ex = h.x + fx * 1.4, ey = h.y + 0.2;
      c.set(ex - (fy > 0.5 ? 1 : 0), ey, Slot.Eye);
      if (fy > 0.5) c.set(ex + 1, ey, Slot.Eye);
    }
  } });
  parts.sort((a, b) => a.depth - b.depth);
  const canvas = new Canvas();
  for (const p of parts) p.draw(canvas);
  // 外轮廓：透明且与不透明像素四邻接 → 轮廓
  const solid = canvas.data.slice();
  const out = new Canvas();
  out.data.set(solid);
  for (let y = -PAD; y < SPRITE_H + PAD; y++) for (let x = -PAD; x < SPRITE_W + PAD; x++) {
    if (canvas.get(x, y) !== Slot.None) continue;
    if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => canvas.get(x + dx, y + dy) !== Slot.None)) out.set(x, y, Slot.Outline);
  }
  const data = new Uint8Array(SPRITE_W * SPRITE_H);
  let clipped = 0;
  for (let y = -PAD; y < SPRITE_H + PAD; y++) for (let x = -PAD; x < SPRITE_W + PAD; x++) {
    const s = out.get(x, y);
    if (s === Slot.None) continue;
    if (x < 0 || y < 0 || x >= SPRITE_W || y >= SPRITE_H) clipped++;
    else data[y * SPRITE_W + x] = s;
  }
  return { data, back, clipped };
}

export type Sheet = Record<Action, Frame[][]>; // [dir][frame]
let cache: Sheet | null = null;
export function buildSheet(): Sheet {
  if (cache) return cache;
  const sheet = {} as Sheet;
  for (const a of actions) {
    sheet[a] = [];
    for (let d = 0; d < 8; d++) {
      sheet[a].push([]);
      for (let f = 0; f < actionSpecs[a].frames; f++) sheet[a][d].push(renderFrame(a, d, f));
    }
  }
  return cache = sheet;
}

/** 3×5 像素数字（背号）。每个数字 15 位，从上到下、从左到右。 */
export const DIGITS = [
  0b111101101101111, 0b010110010010111, 0b111001111100111, 0b111001111001111, 0b101101111001001,
  0b111100111001111, 0b111100111101111, 0b111001001010010, 0b111101111101111, 0b111101111001111,
];
