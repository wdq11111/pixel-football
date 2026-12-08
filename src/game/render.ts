// 画面绘制（规格 iso-pixel-v1.md G 节）：小缓冲区按美术像素画，最近邻放大到画布。
import { Camera } from '../render/camera';
import { depth, project } from '../render/iso';
import { kits, lookFor, lookKey, slotColors } from '../render/kits';
import type { Look } from '../render/kits';
import { PALETTE, TRANSPARENT, pal, rgb } from '../render/palette';
import { buildPitch } from '../render/pitch';
import type { Layer } from '../render/pitch';
import { ANCHOR_X, ANCHOR_Y, DIGITS, SPRITE_H, SPRITE_W, actionSpecs, actions, buildSheet } from '../render/sprites';
import type { Action, Sheet } from '../render/sprites';
import type { Pose } from '../render/anim';

export interface DrawPlayer { id: number; team: 0 | 1; number: number; goalkeeper: boolean; label?: string; x: number; y: number; pose: Pose; injured?: boolean }
export interface DrawBall { x: number; y: number; z: number; roll: number }
export interface DrawState {
  players: DrawPlayer[]; ball: DrawBall;
  selected: number; marking: number; instructed: { id: number; mark: { x: number; y: number } | null }[];
  labels: number[]; // 显示名牌的球员 id
}

const MAX_COLS = Math.max(...actions.map(a => actionSpecs[a].frames));
const rowOf = (a: Action, dir: number) => actions.indexOf(a) * 8 + dir;

function layerCanvas(layer: Layer) {
  const c = document.createElement('canvas');
  c.width = layer.width; c.height = layer.height;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(layer.width, layer.height);
  const lut = PALETTE.map((_, i) => rgb(i));
  for (let i = 0; i < layer.data.length; i++) {
    const v = layer.data[i];
    if (v === TRANSPARENT) continue;
    const [r, g, b] = lut[v];
    img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function pixelCanvas(w: number, h: number, paint: (set: (x: number, y: number, color: number) => void) => void) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  paint((x, y, color) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const [r, g, b] = rgb(color);
    const o = (y * w + x) * 4;
    img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
  });
  ctx.putImageData(img, 0, 0);
  return c;
}

/** 某套外观的动作图集（含扑救镜像）。 */
function buildAtlas(sheet: Sheet, look: Look) {
  const map = slotColors(look);
  const normal = pixelCanvas(MAX_COLS * SPRITE_W, actions.length * 8 * SPRITE_H, set => {
    for (const a of actions) sheet[a].forEach((frames, d) => frames.forEach((fr, f) => {
      const ox = f * SPRITE_W, oy = rowOf(a, d) * SPRITE_H;
      for (let i = 0; i < fr.data.length; i++) if (fr.data[i]) set(ox + i % SPRITE_W, oy + Math.floor(i / SPRITE_W), map[fr.data[i]]);
    }));
  });
  // 镜像：以锚点列为轴水平翻转（x → 2·ANCHOR_X − x），只有扑救用得到
  const mirrored = pixelCanvas(MAX_COLS * SPRITE_W, 8 * SPRITE_H, set => {
    sheet.save.forEach((frames, d) => frames.forEach((fr, f) => {
      for (let i = 0; i < fr.data.length; i++) if (fr.data[i]) {
        const x = 2 * ANCHOR_X - i % SPRITE_W, y = Math.floor(i / SPRITE_W);
        if (x >= 0 && x < SPRITE_W) set(f * SPRITE_W + x, d * SPRITE_H + y, map[fr.data[i]]);
      }
    }));
  });
  return { normal, mirrored };
}

const SHADOW = pal('#10331B');
const RING = pal('#F9D930');
const RING_ORDER = pal('#F08939');
const CROSS_RED = pal('#F63226');
const CROSS_WHITE = pal('#FBF6E1');
const BALL = [pal('#FBF6E1'), pal('#AFBEB6'), pal('#3F4352'), pal('#040612')];

export class Renderer {
  readonly back: HTMLCanvasElement;
  readonly front: HTMLCanvasElement;
  readonly backLayer: Layer;
  readonly frontLayer: Layer;
  readonly buffer: HTMLCanvasElement;
  private readonly bctx: CanvasRenderingContext2D;
  private readonly sheet = buildSheet();
  private readonly atlases = new Map<string, ReturnType<typeof buildAtlas>>();
  /** 上一帧画出的名牌（测试用）。 */
  lastLabels: { id: number; text: string }[] = [];
  private readonly digits = new Map<string, HTMLCanvasElement[]>();
  private readonly shadow: HTMLCanvasElement;
  private readonly ring: HTMLCanvasElement;
  private readonly cross: HTMLCanvasElement;
  private readonly ringOrder: HTMLCanvasElement;
  private readonly balls: HTMLCanvasElement[];
  private readonly ballShadow: HTMLCanvasElement;
  bw = 0; bh = 0;

  constructor() {
    const { back, front } = buildPitch();
    this.backLayer = back;
    this.frontLayer = front;
    this.back = layerCanvas(back);
    this.front = layerCanvas(front);
    this.buffer = document.createElement('canvas');
    this.bctx = this.buffer.getContext('2d', { alpha: false })!;
    // 脚下影子：9×4 椭圆，棋盘格抖动
    this.shadow = pixelCanvas(11, 5, set => {
      for (let y = 0; y < 5; y++) for (let x = 0; x < 11; x++) {
        const dx = (x - 5) / 5.5, dy = (y - 2) / 2.5;
        if (dx * dx + dy * dy <= 1 && (x + y) % 2 === 0) set(x, y, SHADOW);
      }
    });
    const ring = (color: number) => pixelCanvas(17, 9, set => {
      for (let i = 0; i < 64; i++) {
        const a = i / 64 * Math.PI * 2;
        set(Math.round(8 + 7.6 * Math.cos(a)), Math.round(4 + 3.6 * Math.sin(a)), color);
      }
    });
    this.ring = ring(RING);
    // 第 8 步：伤员头顶红十字（7×7，白底红十字，只用调色板色）。
    this.cross = pixelCanvas(7, 7, set => {
      for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
        if ((x === 0 || x === 6) && (y === 0 || y === 6)) continue;
        const plus = (x === 3 && y >= 1 && y <= 5) || (y === 3 && x >= 1 && x <= 5);
        set(x, y, plus ? CROSS_RED : CROSS_WHITE);
      }
    });
    this.ringOrder = ring(RING_ORDER);
    // 球：4×4，3 帧滚动花纹
    this.balls = [0, 1, 2].map(f => pixelCanvas(4, 4, set => {
      const shape = ['.##.', '####', '####', '.##.'];
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        if (shape[y][x] !== '#') continue;
        let c = x + y >= 4 ? BALL[1] : BALL[0];
        if ((x + y * 2 + f) % 5 === 0) c = BALL[2];
        set(x, y, c);
      }
    }));
    this.ballShadow = pixelCanvas(4, 2, set => { set(0, 0, SHADOW); set(2, 0, SHADOW); set(1, 1, SHADOW); set(3, 1, SHADOW); });
  }

  private atlas(look: Look) {
    const key = lookKey(look);
    let a = this.atlases.get(key);
    if (!a) { a = buildAtlas(this.sheet, look); this.atlases.set(key, a); }
    return a;
  }
  private digitSet(color: string) {
    let d = this.digits.get(color);
    if (!d) {
      const c = pal(color);
      d = DIGITS.map(bits => pixelCanvas(3, 5, set => {
        for (let i = 0; i < 15; i++) if (bits & (1 << (14 - i))) set(i % 3, Math.floor(i / 3), c);
      }));
      this.digits.set(color, d);
    }
    return d;
  }

  /** 预热：生成本场所有外观的图集，避免比赛中卡顿。 */
  prepare(players: { id: number; team: 0 | 1; goalkeeper: boolean }[]) {
    for (const p of players) this.atlas(lookFor(p.team, p.goalkeeper, p.id));
  }

  /** 画一帧到小缓冲区，再放大到 target。返回缓冲区里用到的区域（测试用）。 */
  draw(target: CanvasRenderingContext2D, camera: Camera, state: DrawState, dpr: number) {
    const view = camera.view;
    const zoom = camera.zoom;
    const c = project(camera.x, camera.y);
    const o = { x: view.width / 2, y: view.top + (view.height - view.top - view.bottom) / 2 };
    const fx = c.x - o.x / zoom, fy = c.y - o.y / zoom; // 缓冲区左上角的美术像素坐标（浮点）
    const ox = Math.floor(fx), oy = Math.floor(fy);
    const bw = Math.ceil(view.width / zoom) + 2, bh = Math.ceil(view.height / zoom) + 2;
    if (this.buffer.width < bw || this.buffer.height < bh) {
      this.buffer.width = Math.max(this.buffer.width, bw);
      this.buffer.height = Math.max(this.buffer.height, bh);
    }
    this.bw = bw; this.bh = bh;
    const g = this.bctx;
    g.imageSmoothingEnabled = false;
    g.fillStyle = PALETTE[pal('#111517')];
    g.fillRect(0, 0, bw, bh);
    const blit = (img: HTMLCanvasElement, layer: Layer) => {
      const sx = ox - layer.ox, sy = oy - layer.oy;
      const x0 = Math.max(0, sx), y0 = Math.max(0, sy);
      const x1 = Math.min(layer.width, sx + bw), y1 = Math.min(layer.height, sy + bh);
      if (x1 > x0 && y1 > y0) g.drawImage(img, x0, y0, x1 - x0, y1 - y0, x0 - sx, y0 - sy, x1 - x0, y1 - y0);
    };
    blit(this.back, this.backLayer);
    const at = (x: number, y: number, z = 0) => { const p = project(x, y, z); return { x: Math.round(p.x) - ox, y: Math.round(p.y) - oy }; };
    // 脚下圈与盯人线
    const byId = new Map(state.players.map(p => [p.id, p]));
    for (const ins of state.instructed) {
      const p = byId.get(ins.id);
      if (!p) continue;
      const s = at(p.x, p.y);
      g.drawImage(this.ringOrder, s.x - 8, s.y - 4);
      if (ins.mark) this.dashed(g, s, at(ins.mark.x, ins.mark.y));
    }
    for (const id of [state.selected, state.marking]) {
      const p = byId.get(id);
      if (p) { const s = at(p.x, p.y); g.drawImage(this.ring, s.x - 8, s.y - 4); }
    }
    // 影子
    for (const p of state.players) { const s = at(p.x, p.y); g.drawImage(this.shadow, s.x - 5, s.y - 2); }
    const b = state.ball;
    const bs = at(b.x + b.z * 0.15, b.y + b.z * 0.15);
    if (b.z < 6) g.drawImage(this.ballShadow, bs.x - 2, bs.y - 1);
    // 球员与球按深度
    const items: { d: number; draw: () => void }[] = state.players.map(p => ({
      d: depth(p.x, p.y) + p.id * 1e-6,
      draw: () => {
        const look = lookFor(p.team, p.goalkeeper, p.id);
        const atlas = this.atlas(look);
        const s = at(p.x, p.y);
        const { action, dir, frame, mirror } = p.pose;
        if (mirror) g.drawImage(atlas.mirrored, frame * SPRITE_W, dir * SPRITE_H, SPRITE_W, SPRITE_H, s.x - ANCHOR_X, s.y - ANCHOR_Y, SPRITE_W, SPRITE_H);
        else g.drawImage(atlas.normal, frame * SPRITE_W, rowOf(action, dir) * SPRITE_H, SPRITE_W, SPRITE_H, s.x - ANCHOR_X, s.y - ANCHOR_Y, SPRITE_W, SPRITE_H);
        const back = mirror ? null : this.sheet[action][dir][frame].back;
        if (back) {
          const digits = this.digitSet(kits[look.kit].number);
          const text = String(p.number);
          let x = s.x + back.x - (text.length === 2 ? 3 : 1);
          for (const ch of text) { g.drawImage(digits[+ch], x, s.y + back.y); x += 4; }
        }
        if (p.injured) g.drawImage(this.cross, s.x - 3, s.y - ANCHOR_Y - 2);
      },
    }));
    items.push({ d: depth(b.x, b.y) + 0.001, draw: () => {
      const s = at(b.x, b.y, b.z);
      g.drawImage(this.balls[Math.floor(b.roll) % 3], s.x - 2, s.y - 4);
    } });
    items.sort((a, z) => a.d - z.d);
    for (const it of items) it.draw();
    blit(this.front, this.frontLayer);
    // 放大：小数部分做画布偏移，镜头移动更平滑
    target.imageSmoothingEnabled = false;
    const scale = zoom * dpr;
    target.drawImage(this.buffer, 0, 0, bw, bh, -(fx - ox) * scale, -(fy - oy) * scale, bw * scale, bh * scale);
    // 名牌（CSS 像素，清晰小字）
    target.save();
    target.scale(dpr, dpr);
    target.font = '700 11px system-ui, -apple-system, sans-serif';
    target.textAlign = 'center';
    target.textBaseline = 'bottom';
    target.lineWidth = 3;
    target.strokeStyle = '#040612';
    this.lastLabels = [];
    for (const id of state.labels) {
      const p = byId.get(id);
      if (!p) continue;
      const text = p.label || String(p.number);
      this.lastLabels.push({ id, text });
      const s = camera.toScreen(p.x, p.y, 2.2);
      target.fillStyle = p.team === 0 ? '#D0D7C8' : '#FCEAA6';
      target.strokeText(text, s.x, s.y);
      target.fillText(text, s.x, s.y);
    }
    target.restore();
  }

  private dashed(g: CanvasRenderingContext2D, a: { x: number; y: number }, b: { x: number; y: number }) {
    g.fillStyle = PALETTE[RING];
    const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    for (let i = 0; i <= n; i++) {
      if (i % 6 > 2) continue;
      g.fillRect(Math.round(a.x + (b.x - a.x) * i / n), Math.round(a.y + (b.y - a.y) * i / n), 1, 1);
    }
  }
}
