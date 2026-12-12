// 球场与外围位图（规格 iso-pixel-v1.md C 节）。输出调色板索引位图：背景层（球员身后）+ 前景层（盖在球员上面）。
import { H, PITCH_X as X, PITCH_Y as Y, S, bounds, project } from './iso';
import { TRANSPARENT, hash, pal } from './palette';

export const POST = 3.66;
export const BAR = 2.44;
export const APRON = 4.5;    // 线外草地
export const BOARD = 5;      // 广告牌离线距离
export const TRACK = 7;      // 看台起点离线距离
export const TIERS = 4, TIER_DEPTH = 3, TIER_RISE = 2, WALL = 1.2, BACK_WALL = 10;
export const SHADOW_SIDE = 5;   // 远侧边线阴影带宽（米）
export const SHADOW_END = 4;    // 远侧底线阴影带宽（米）
const EXT = TRACK + TIERS * TIER_DEPTH + 1; // 远侧世界范围
const NEAR = 8;                              // 近侧世界范围

export const C = {
  stripeA: pal('#48961E'), stripeB: pal('#37861C'), tuft: pal('#2B791E'),
  shadeA: pal('#2B791E'), shadeB: pal('#206B1E'), shadeTuft: pal('#1C5824'),
  apron: pal('#2B791E'), apronTuft: pal('#206B1E'), apronShade: pal('#1C5824'), apronShadeTuft: pal('#10331B'),
  line: pal('#FBF6E1'), lineShade: pal('#D0D7C8'),
  track: pal('#5E5854'), trackDot: pal('#3F4352'), trackShade: pal('#3F4352'),
  void: pal('#111517'), concrete: pal('#7F8082'), concreteDark: pal('#5E5854'), concreteEdge: pal('#AFBEB6'),
  seat: pal('#263347'), seatDark: pal('#10264E'), wall: pal('#3F4352'), wallTop: pal('#949BAE'),
  net: pal('#D0D7C8'), post: pal('#FBF6E1'), postShade: pal('#AFBEB6'), flag: pal('#F9D930'),
  boardFrame: pal('#111517'),
};
const skins = ['#F9AF5A', '#C86832', '#86492A', '#FCEAA6'].map(pal);
const crowd = ['#2E53D3', '#F63226', '#F9D930', '#FBF6E1', '#1EABA0', '#F08939', '#851621', '#13827C', '#946539', '#2D1D22', '#63AE18', '#597EAE'].map(pal);
const sponsors: [number, number, number][] = [
  [pal('#2E53D3'), pal('#FBF6E1'), pal('#F9D930')],
  [pal('#F63226'), pal('#F9D930'), pal('#FBF6E1')],
  [pal('#111517'), pal('#1EABA0'), pal('#FBF6E1')],
  [pal('#F9D930'), pal('#B83324'), pal('#111517')],
];

export interface Layer { width: number; height: number; ox: number; oy: number; data: Uint8Array }

/** 位图左上角对应的屏幕美术像素坐标与尺寸。 */
export function pitchFrame() {
  const b = bounds(-X - EXT, X + NEAR, -Y - EXT, Y + NEAR, BACK_WALL + 1);
  const ox = Math.floor(b.left) - 2, oy = Math.floor(b.top) - 2;
  return { ox, oy, width: Math.ceil(b.right) + 2 - ox, height: Math.ceil(b.bottom) + 2 - oy };
}

class Bitmap implements Layer {
  data: Uint8Array;
  constructor(public width: number, public height: number, public ox: number, public oy: number) {
    this.data = new Uint8Array(width * height).fill(TRANSPARENT);
  }
  set(px: number, py: number, c: number) {
    const x = px - this.ox, y = py - this.oy;
    if (x >= 0 && y >= 0 && x < this.width && y < this.height) this.data[y * this.width + x] = c;
  }
  get(px: number, py: number) {
    const x = px - this.ox, y = py - this.oy;
    return x >= 0 && y >= 0 && x < this.width && y < this.height ? this.data[y * this.width + x] : TRANSPARENT;
  }
  /** 凸多边形（屏幕坐标）按像素中心填充；color 可按像素算。 */
  fill(pts: { x: number; y: number }[], color: number | ((px: number, py: number) => number)) {
    const ys = pts.map(p => p.y);
    for (let py = Math.floor(Math.min(...ys)); py <= Math.ceil(Math.max(...ys)); py++) {
      const yc = py + 0.5;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if ((a.y <= yc && b.y > yc) || (b.y <= yc && a.y > yc)) {
          const x = a.x + (yc - a.y) * (b.x - a.x) / (b.y - a.y);
          lo = Math.min(lo, x); hi = Math.max(hi, x);
        }
      }
      for (let px = Math.ceil(lo - 0.5); px <= Math.floor(hi - 0.5); px++) {
        const c = typeof color === 'number' ? color : color(px, py);
        if (c !== TRANSPARENT) this.set(px, py, c);
      }
    }
  }
  /** Bresenham 直线（屏幕坐标取整）。 */
  line(x0: number, y0: number, x1: number, y1: number, color: (px: number, py: number) => number, thick = 1) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      for (let t = 0; t < thick; t++) this.set(x0 + t, y0, color(x0 + t, y0));
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
}

/** 屏幕像素中心 → 世界地面点。 */
const ground = (px: number, py: number) => {
  const sx = px + 0.5, sy = py + 0.5;
  return { x: sx / (2 * S) + sy / S, y: sy / S - sx / (2 * S) };
};
/** 阴影：远侧两面看台投下的阴影带，边缘 1 米棋盘格过渡。 */
export function shaded(x: number, y: number, px: number, py: number) {
  const d = Math.min(y - (-Y + SHADOW_SIDE), x - (-X + SHADOW_END)); // < 0 在阴影里
  if (d < -1) return true;
  if (d < 0) return ((px + py) & 1) === 0;
  return false;
}

function groundColor(px: number, py: number) {
  const { x, y } = ground(px, py);
  const shade = shaded(x, y, px, py);
  const tuft = hash(px, py, 7) % 100 < 6;
  if (Math.abs(x) <= X && Math.abs(y) <= Y) {
    const stripe = Math.min(11, Math.floor((x + X) / (2 * X / 12))) % 2;
    if (tuft) return shade ? C.shadeTuft : C.tuft;
    return shade ? (stripe ? C.shadeB : C.shadeA) : (stripe ? C.stripeB : C.stripeA);
  }
  if (Math.abs(x) <= X + APRON && Math.abs(y) <= Y + APRON) {
    if (tuft) return shade ? C.apronShadeTuft : C.apronTuft;
    return shade ? C.apronShade : C.apron;
  }
  if (x >= -X - TRACK && x <= X + TRACK && y >= -Y - TRACK && y <= Y + TRACK) {
    if (hash(px, py, 3) % 100 < 10) return C.trackDot;
    return shade ? C.trackShade : C.track;
  }
  return C.void;
}

type V3 = [number, number, number];
const P = ([x, y, z]: V3) => project(x, y, z);

/** 竖直面：沿 y = const（axis 'x'）或 x = const（axis 'y'）的矩形，u ∈ [a, b] 为沿面坐标，z ∈ [z0, z1]。 */
function wall(bmp: Bitmap, axis: 'x' | 'y', at: number, a: number, b: number, z0: number, z1: number,
  color: number | ((u: number, z: number, px: number, py: number) => number)) {
  const pt = (u: number, z: number): V3 => axis === 'x' ? [u, at, z] : [at, u, z];
  const quad = [P(pt(a, z0)), P(pt(b, z0)), P(pt(b, z1)), P(pt(a, z1))];
  if (typeof color === 'number') { bmp.fill(quad, color); return; }
  bmp.fill(quad, (px, py) => {
    const sx = px + 0.5, sy = py + 0.5;
    // axis x：x − y = sx/S → x = sx/S + at；axis y：y = at − sx/S
    const u = axis === 'x' ? sx / S + at : at - sx / S;
    const xy = axis === 'x' ? u + at : at + u;
    const z = (xy * S / 2 - sy) / H;
    return color(u, z, px, py);
  });
}
/** 水平面 z = const 上的矩形。 */
function slab(bmp: Bitmap, x0: number, x1: number, y0: number, y1: number, z: number, color: number | ((px: number, py: number) => number)) {
  bmp.fill([P([x0, y0, z]), P([x1, y0, z]), P([x1, y1, z]), P([x0, y1, z])], color);
}

function crowdColor(px: number, py: number) {
  const col = ((px % 3) + 3) % 3;
  if (col === 2) return C.seatDark;
  const row = ((py % 4) + 4) % 4;
  const who = hash(Math.floor(px / 3), py >> 2, 11);
  if (who % 100 < 18) return row === 3 ? C.seatDark : C.seat; // 空座
  if (row === 0) return skins[who % skins.length];
  if (row === 3) return C.seatDark;
  return crowd[(who >>> 8) % crowd.length];
}

function stands(bmp: Bitmap) {
  // 远侧边线外看台（沿 x），台阶向 −y 升高；远到近画
  const x0 = -X - TRACK, x1 = X + TRACK;
  for (let i = TIERS - 1; i >= 0; i--) {
    const front = -Y - TRACK - i * TIER_DEPTH, back = front - TIER_DEPTH;
    const top = WALL + i * TIER_RISE, below = i ? WALL + (i - 1) * TIER_RISE : 0;
    if (i === TIERS - 1) {
      wall(bmp, 'x', back, x0, x1, top, BACK_WALL, (u, z) => z > BACK_WALL - 0.35 ? C.wallTop : C.wall);
    }
    slab(bmp, x0, x1, back, front, top, crowdColor);
    wall(bmp, 'x', front, x0, x1, below, top, (u, z, px, py) => z > top - 0.2 ? C.concreteEdge : i ? crowdColor(px, py) : C.concrete);
    wall(bmp, 'y', x1, back, front, 0, top, C.concreteDark); // 近端侧面
  }
  // 远侧球门后看台（沿 y），台阶向 −x 升高
  const y0 = -Y - TRACK, y1 = Y + TRACK;
  for (let i = TIERS - 1; i >= 0; i--) {
    const front = -X - TRACK - i * TIER_DEPTH, back = front - TIER_DEPTH;
    const top = WALL + i * TIER_RISE, below = i ? WALL + (i - 1) * TIER_RISE : 0;
    if (i === TIERS - 1) wall(bmp, 'y', back, y0, y1, top, BACK_WALL, (u, z) => z > BACK_WALL - 0.35 ? C.wallTop : C.wall);
    slab(bmp, back, front, y0, y1, top, crowdColor);
    wall(bmp, 'y', front, y0, y1, below, top, (u, z, px, py) => z > top - 0.2 ? C.concreteEdge : i ? crowdColor(px, py) : C.concrete);
    wall(bmp, 'x', y1, back, front, 0, top, C.concreteDark);
  }
}

const BOARD_H = 0.9;
function boardColor(u: number, z: number) {
  if (z > BOARD_H - 0.12 || z < 0.06) return C.boardFrame;
  const block = Math.floor((u + 100) / 10);
  const [bg, fg, dot] = sponsors[((block % 4) + 4) % 4];
  const local = ((u % 10) + 10) % 10;
  if (local < 0.15) return C.boardFrame;
  if (local > 3 && local < 7.5 && z > 0.3 && z < 0.6) return fg;
  if (Math.abs(local - 1.8) < 0.45 && Math.abs(z - 0.45) < 0.18) return dot;
  return bg;
}
function boards(bmp: Bitmap, near: boolean) {
  const e = X + BOARD, f = Y + BOARD;
  if (near) {
    wall(bmp, 'x', f, -e, e, 0, BOARD_H, boardColor);
    wall(bmp, 'y', e, -f, f, 0, BOARD_H, boardColor);
  } else {
    wall(bmp, 'y', -e, -f, f, 0, BOARD_H, boardColor);
    wall(bmp, 'x', -f, -e, e, 0, BOARD_H, boardColor);
  }
}

const dither = (c: number) => (px: number, py: number) => ((px + py) & 1) ? TRANSPARENT : c;
function goal(bmp: Bitmap, side: -1 | 1) {
  const gx = side * X, bx = side * (X + 2);
  const nets = () => {
    wall(bmp, 'y', bx, -POST, POST, 0, BAR * 0.85, (u, z, px, py) => dither(C.net)(px, py));
    wall(bmp, 'x', -POST, Math.min(gx, bx), Math.max(gx, bx), 0, BAR, (u, z, px, py) => z < BAR - (BAR * 0.15) * Math.abs(u - gx) / 2 ? dither(C.net)(px, py) : TRANSPARENT);
    wall(bmp, 'x', POST, Math.min(gx, bx), Math.max(gx, bx), 0, BAR, (u, z, px, py) => z < BAR - (BAR * 0.15) * Math.abs(u - gx) / 2 ? dither(C.net)(px, py) : TRANSPARENT);
    bmp.fill([P([gx, -POST, BAR]), P([bx, -POST, BAR * 0.85]), P([bx, POST, BAR * 0.85]), P([gx, POST, BAR])], dither(C.net));
  };
  const frame = () => {
    for (const y of [-POST, POST]) {
      const a = P([gx, y, 0]), b = P([gx, y, BAR]);
      bmp.line(a.x, a.y, b.x, b.y, (px) => px === Math.round(a.x) ? C.post : C.postShade, 2);
    }
    const a = P([gx, -POST, BAR]), b = P([gx, POST, BAR]);
    bmp.line(a.x, a.y, b.x, b.y, () => C.post, 1);
    bmp.line(a.x, a.y + 1, b.x, b.y + 1, () => C.postShade, 1);
  };
  if (side < 0) { nets(); frame(); } else { frame(); nets(); }
}

function flag(bmp: Bitmap, x: number, y: number) {
  const a = P([x, y, 0]), b = P([x, y, 1.5]);
  bmp.line(a.x, a.y, b.x, b.y, () => C.post);
  const fx = Math.round(b.x), fy = Math.round(b.y);
  for (let i = 1; i <= 3; i++) for (let j = 0; j < 2; j++) bmp.set(fx + i, fy + j, C.flag);
}

function markings(bmp: Bitmap) {
  const color = (px: number, py: number) => {
    const { x, y } = ground(px, py);
    return shaded(x, y, px, py) ? C.lineShade : C.line;
  };
  const seg = (x0: number, y0: number, x1: number, y1: number) => {
    const a = project(x0, y0), b = project(x1, y1);
    bmp.line(a.x, a.y, b.x, b.y, color);
  };
  const arc = (cx: number, cy: number, r: number, keep: (x: number, y: number) => boolean = () => true) => {
    const n = Math.max(24, Math.ceil(r * S * 4));
    let prev: { x: number; y: number } | null = null;
    for (let i = 0; i <= n; i++) {
      const a = i / n * Math.PI * 2;
      const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
      const cur = { x, y };
      if (prev && keep(x, y) && keep(prev.x, prev.y)) seg(prev.x, prev.y, x, y);
      prev = cur;
    }
  };
  const spot = (x: number, y: number) => {
    const p = project(x, y);
    const px = Math.round(p.x), py = Math.round(p.y);
    for (const [dx, dy] of [[0, 0], [-1, 0], [1, 0], [0, -1]]) bmp.set(px + dx, py + dy, color(px + dx, py + dy));
  };
  seg(-X, -Y, X, -Y); seg(-X, Y, X, Y); seg(-X, -Y, -X, Y); seg(X, -Y, X, Y); seg(0, -Y, 0, Y);
  arc(0, 0, 9.15);
  spot(0, 0);
  for (const s of [-1, 1]) {
    const bx = s * (X - 16.5), gx = s * (X - 5.5);
    seg(s * X, -20.16, bx, -20.16); seg(s * X, 20.16, bx, 20.16); seg(bx, -20.16, bx, 20.16);
    seg(s * X, -9.16, gx, -9.16); seg(s * X, 9.16, gx, 9.16); seg(gx, -9.16, gx, 9.16);
    spot(s * (X - 11), 0);
    arc(s * (X - 11), 0, 9.15, x => Math.abs(x) < X - 16.5 + 0.01);
    for (const t of [-1, 1]) arc(s * X, t * Y, 1, (x, y) => Math.abs(x) <= X + 0.01 && Math.abs(y) <= Y + 0.01);
  }
}

export function buildPitch(): { back: Layer; front: Layer } {
  const f = pitchFrame();
  const back = new Bitmap(f.width, f.height, f.ox, f.oy);
  const front = new Bitmap(f.width, f.height, f.ox, f.oy);
  for (let py = f.oy; py < f.oy + f.height; py++) {
    for (let px = f.ox; px < f.ox + f.width; px++) back.set(px, py, groundColor(px, py));
  }
  markings(back);
  stands(back);
  boards(back, false);
  goal(back, -1);
  flag(back, -X, -Y); flag(back, X, -Y); flag(back, -X, Y);
  flag(front, X, Y);
  goal(front, 1);
  boards(front, true);
  return { back, front };
}
