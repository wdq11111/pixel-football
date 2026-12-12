// 动画器（规格 iso-pixel-v1.md E 节）：从模拟状态推出每名球员的动作、朝向、帧号。只读模拟，不写。
// 时间轴用「画面 tick」vclock：平时等于模拟 tick（可带小数），进球定格时模拟不走、画面 tick 继续走。
import type { State } from '../sim/types';
import { project, screenDir } from './iso';
import { hash } from './palette';
import { RUN_STRIDE, actionSpecs } from './sprites';
import type { Action } from './sprites';

export const RUN_SPEED = 0.5, FACE_SPEED = 0.6, TURN_TICKS = 3, BACK_SPEED = 3, BACK_TICKS = 6, KEEP_ANGLE = 32, CELEBRATE_TICKS = 50, CELEBRATE_RADIUS = 15, FALL_HOLD = 10;
const INJURY_HOLD = 30;
const priority: Partial<Record<Action, number>> = { celebrate: 0.5, pass: 1, shoot: 2, tackle: 3, fall: 4, save: 5 };
const DT = 0.05;

interface Anim {
  action: Action | null; // 一次性/庆祝动作；null = 跑/站
  started: number; until: number;
  dir: number; pending: number; pendingCount: number;
  mirror: boolean; lock: boolean;
  phase: number; // 跑步相位（帧）
  moving: boolean;
  back: boolean; // 倒退跑（慢速后撤时面朝球）
  backCount: number;
}
export interface Pose { action: Action; dir: number; frame: number; mirror: boolean; back?: boolean }

export class Animator {
  private anims: Anim[] = [];
  private cursor = 0;
  private prevOwner = -1;
  private lastFlight: object | null = null;
  private prevX: number[] = [];
  private prevY: number[] = [];
  vclock = 0;

  constructor(state: State) {
    for (const p of state.players) {
      this.anims[p.id] = { action: null, started: 0, until: 0, dir: p.team === 0 ? 1 : 5, pending: -1, pendingCount: 0, mirror: false, lock: false, phase: hash(p.id) % 6, moving: false, back: false, backCount: 0 };
      this.prevX[p.id] = p.x; this.prevY[p.id] = p.y;
    }
    this.prevOwner = state.ball.owner;
    this.lastFlight = state.ball.flight;
    this.cursor = state.events.length;
  }

  private start(id: number, action: Action, vclock: number, dir?: number, mirror = false) {
    const a = this.anims[id];
    if (!a) return;
    // 正在播的高优先级动作只在前 60% 挡住低优先级动作（例如门将扑救落地后马上开球）
    const blocking = a.action && vclock < a.started + (a.until - a.started) * 0.6;
    const current = blocking ? priority[a.action!] ?? 0 : -1;
    if ((priority[action] ?? 0) < current) return;
    const spec = actionSpecs[action];
    a.action = action;
    a.started = vclock;
    a.until = action === 'celebrate' ? vclock + CELEBRATE_TICKS : vclock + spec.frames * spec.ticks + (action === 'fall' ? FALL_HOLD : 0);
    a.mirror = mirror;
    a.lock = dir !== undefined;
    if (dir !== undefined) { a.dir = dir; a.pending = -1; a.pendingCount = 0; }
  }

  /** 每个模拟 tick 之后调用一次。vclock 默认等于 state.tick。 */
  update(state: State, vclock = state.tick) {
    this.vclock = vclock;
    const players = state.players, ball = state.ball;
    // 出脚：球的 flight 换成了新对象（引擎每次踢球都新建）
    const f = ball.flight;
    if (f && f !== this.lastFlight && players[f.from]) {
      const p = players[f.from];
      this.start(p.id, f.kind === 'shot' ? 'shoot' : 'pass', vclock, screenDir(f.x - p.x, f.y - p.y));
    }
    this.lastFlight = f;
    // 抢断：持球人换了队，且不是传球被截
    const owner = ball.owner;
    if (owner >= 0 && this.prevOwner >= 0 && owner !== this.prevOwner && players[owner].team !== players[this.prevOwner].team) {
      const q = players[owner], p = players[this.prevOwner];
      this.start(owner, 'tackle', vclock, screenDir(p.x - q.x, p.y - q.y));
    }
    this.prevOwner = owner;
    for (; this.cursor < state.events.length; this.cursor++) {
      const e = state.events[this.cursor];
      if (e.type === 'save' && e.player !== undefined) {
        const gk = players[e.player];
        const bx = (e.x ?? ball.x) - gk.x, by = (e.y ?? ball.y) - gk.y;
        // 面向射门人，再按球在身体哪一侧决定扑向
        const shooter = e.other !== undefined ? players[e.other] : null;
        const face = shooter ? screenDir(shooter.x - gk.x, shooter.y - gk.y) : screenDir(bx, by);
        const a = face * Math.PI / 4;
        // 屏幕朝向 → 世界朝向近似：用投影的逆把屏幕向量转回地面
        const hx = Math.cos(a) / 12 + Math.sin(a) / 6, hy = Math.sin(a) / 6 - Math.cos(a) / 12;
        const right = -hy * bx + hx * by; // 身体右侧 = (−hy, hx)
        const mirror = right < 0;
        this.start(gk.id, 'save', vclock, face, mirror);
      } else if (e.type === 'foul' && e.player !== undefined && e.other !== undefined) {
        const q = players[e.player], p = players[e.other];
        this.start(q.id, 'tackle', vclock, screenDir(p.x - q.x, p.y - q.y));
        this.start(p.id, 'fall', vclock, this.anims[p.id].dir);
      } else if (e.type === 'injury' && e.player !== undefined && this.anims[e.player]) {
        // 第 8 步：伤员倒地约 2 秒（规格 injury-penalty-v1.md E 节）。
        this.start(e.player, 'fall', vclock, this.anims[e.player].dir);
        this.anims[e.player].until += INJURY_HOLD;
      } else if (e.type === 'goal' && e.team !== undefined) {
        // 进球那一 tick 引擎已把球员拉回开球位置，用上一 tick 的位置判断谁在附近
        let scorer = e.player !== undefined && players[e.player]?.team === e.team ? e.player : -1;
        if (scorer < 0) { // 乌龙球：离球门最近的进攻方球员庆祝
          let best = Infinity;
          for (const p of players) if (p.onPitch && p.team === e.team) {
            const d = (this.prevX[p.id] - (e.x ?? 0)) ** 2 + (this.prevY[p.id] - (e.y ?? 0)) ** 2;
            if (d < best) { best = d; scorer = p.id; }
          }
        }
        if (scorer >= 0) for (const p of players) {
          if (!p.onPitch || p.team !== e.team) continue;
          const d = Math.hypot(this.prevX[p.id] - this.prevX[scorer], this.prevY[p.id] - this.prevY[scorer]);
          if (p.id === scorer || d <= CELEBRATE_RADIUS) this.start(p.id, 'celebrate', vclock, 2);
        }
      }
    }
    // 跑/站与朝向
    for (const p of players) {
      const a = this.anims[p.id];
      if (a.action && vclock >= a.until) { a.action = null; a.lock = false; }
      const speed = Math.hypot(p.vx, p.vy);
      const was = a.moving;
      a.moving = speed > RUN_SPEED;
      const bx = ball.x - p.x, by = ball.y - p.y;
      // 慢速后撤（速度方向背离球）：面朝球倒退着跑，跑步帧倒放
      // 带回差：进入倒退要明显背离球，退出要明显转向或加速；并且条件连续成立 BACK_TICKS 才切换，免得来回翻
      const bd = Math.hypot(bx, by), cos = speed > 0 && bd > 0 ? (p.vx * bx + p.vy * by) / (speed * bd) : 1;
      const wantBack = a.moving && bd > 2 && (a.back ? speed < BACK_SPEED + 0.8 && cos < 0.1 : speed < BACK_SPEED && cos < -0.3);
      if (wantBack === a.back) a.backCount = 0;
      else if (++a.backCount >= BACK_TICKS || !a.moving || !was) { a.back = wantBack; a.backCount = 0; }
      a.phase += (a.back ? -1 : 1) * speed * DT / RUN_STRIDE;
      if (a.phase < 0) a.phase += 6000;
      if (!a.lock) {
        const fx = speed > FACE_SPEED && !a.back ? p.vx : bx, fy = speed > FACE_SPEED && !a.back ? p.vy : by;
        // 方向在当前朝向 ±KEEP_ANGLE° 以内就不转（8 方向的边界是 ±22.5°），免得贴着边界来回翻
        const v = project(fx, fy), cur = a.dir * Math.PI / 4;
        const diff = Math.abs(((Math.atan2(v.y, v.x) - cur + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
        const want = (fx === 0 && fy === 0) || diff <= KEEP_ANGLE * Math.PI / 180 ? a.dir : screenDir(fx, fy);
        if (want === a.dir) { a.pending = -1; a.pendingCount = 0; }
        else if (want === a.pending) { if (++a.pendingCount >= TURN_TICKS) { a.dir = want; a.pending = -1; a.pendingCount = 0; } }
        else { a.pending = want; a.pendingCount = 1; }
      }
      this.prevX[p.id] = p.x; this.prevY[p.id] = p.y;
    }
  }

  /** 画面每帧调用。 */
  pose(id: number, vclock = this.vclock): Pose {
    const a = this.anims[id];
    if (a.action && vclock < a.until) {
      const spec = actionSpecs[a.action];
      const n = Math.floor((vclock - a.started) / spec.ticks);
      const frame = spec.loop ? n % spec.frames : Math.min(spec.frames - 1, n);
      // 镜像扑救：用镜像朝向的帧再水平翻转
      const dir = a.mirror ? (12 - a.dir) % 8 : a.dir;
      return { action: a.action, dir, frame, mirror: a.mirror };
    }
    if (a.moving) return { action: 'run', dir: a.dir, frame: Math.floor(a.phase) % 6, mirror: false, ...(a.back ? { back: true } : {}) };
    return { action: 'idle', dir: a.dir, frame: Math.floor((vclock + (hash(id, 3) % 20)) / 10) % 2, mirror: false };
  }
}
