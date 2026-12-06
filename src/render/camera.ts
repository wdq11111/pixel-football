// 镜头（规格 iso-pixel-v1.md F 节）。纯逻辑：屏幕单位为 CSS 像素，zoom = 每个美术像素占多少 CSS 像素。
import { PITCH_X, PITCH_Y, bounds, project, unproject } from './iso';
import type { Point } from './iso';

export interface View { width: number; height: number; top: number; bottom: number } // top/bottom = 被界面挡住的高度
export type CameraMode = 'follow' | 'free' | 'full';
export interface BallLike { x: number; y: number; vx: number; vy: number }

export const LEAD = 0.35;        // 往前看的秒数
export const SMOOTH = 4;         // 平滑速度（1/秒）
export const MARGIN = 8;         // 中心可超出球场的米数
export const IDLE_RESUME = 4;    // 自由模式无操作多少秒后恢复跟球
export const FOLLOW_WIDTH = 520; // 默认跟球时可见区宽多少美术像素（≈ 61 米地面）
export const HIGHLIGHT = 1.4;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function visibleCenter(view: View): Point {
  return { x: view.width / 2, y: view.top + (view.height - view.top - view.bottom) / 2 };
}
export function fitZoom(view: View) {
  const b = bounds(-PITCH_X - 6, PITCH_X + 6, -PITCH_Y - 6, PITCH_Y + 6, 0);
  return Math.min(view.width / (b.right - b.left), (view.height - view.top - view.bottom) / (b.bottom - b.top));
}
export const maxZoom = (view: View) => Math.max(fitZoom(view) * 4, 5);
export const followZoom = (view: View) => clamp(view.width / FOLLOW_WIDTH, fitZoom(view), maxZoom(view));

export class Camera {
  x = 0; y = 0;            // 中心（世界地面坐标）
  zoom: number;
  mode: CameraMode = 'follow';
  view: View;
  private userZoom: number; // 跟球时用户选的缩放
  private idle = 0;
  private focus: { x: number; y: number; until: number } | null = null;
  private time = 0;

  constructor(view: View) {
    this.view = view;
    this.zoom = this.userZoom = followZoom(view);
  }

  resize(view: View) {
    const scale = followZoom(view) / followZoom(this.view);
    this.view = view;
    this.userZoom = clamp(this.userZoom * scale, fitZoom(view), maxZoom(view));
    this.zoom = clamp(this.zoom * scale, fitZoom(view), maxZoom(view));
  }

  /** 世界 → 屏幕（CSS 像素）。 */
  toScreen(x: number, y: number, z = 0): Point {
    const p = project(x, y, z), c = project(this.x, this.y), o = visibleCenter(this.view);
    return { x: (p.x - c.x) * this.zoom + o.x, y: (p.y - c.y) * this.zoom + o.y };
  }
  /** 屏幕 → 世界地面点。 */
  toWorld(sx: number, sy: number): Point {
    const c = project(this.x, this.y), o = visibleCenter(this.view);
    return unproject(c.x + (sx - o.x) / this.zoom, c.y + (sy - o.y) / this.zoom);
  }
  /** 缓冲区左上角对应的美术像素坐标（整数，保证背景按整像素贴）。 */
  origin(): Point {
    const c = project(this.x, this.y), o = visibleCenter(this.view);
    return { x: Math.round(c.x - o.x / this.zoom), y: Math.round(c.y - o.y / this.zoom) };
  }

  private setCenter(x: number, y: number) {
    this.x = clamp(x, -PITCH_X - MARGIN, PITCH_X + MARGIN);
    this.y = clamp(y, -PITCH_Y - MARGIN, PITCH_Y + MARGIN);
  }

  /** 双指缩放 / 滚轮：屏幕点 (sx, sy) 下的世界点保持不动。 */
  zoomAt(sx: number, sy: number, zoom: number) {
    const w = this.toWorld(sx, sy);
    this.zoom = clamp(zoom, fitZoom(this.view), maxZoom(this.view));
    const o = visibleCenter(this.view), p = project(w.x, w.y);
    const c = unproject(p.x - (sx - o.x) / this.zoom, p.y - (sy - o.y) / this.zoom);
    this.x = c.x; this.y = c.y; // 缩放时不夹中心，保证手指下的点不动
    this.free();
  }
  /** 单指拖动：屏幕位移 (dx, dy)。 */
  pan(dx: number, dy: number) {
    const c = project(this.x, this.y);
    const w = unproject(c.x - dx / this.zoom, c.y - dy / this.zoom);
    this.setCenter(w.x, w.y);
    this.free();
  }
  private free() {
    if (this.mode === 'follow') this.userZoom = this.zoom;
    this.mode = 'free';
    this.idle = 0;
  }
  /** 「全场 / 跟球」按钮。 */
  toggleFull() {
    if (this.mode === 'full') this.follow();
    else { if (this.mode === 'follow') this.userZoom = this.zoom; this.mode = 'full'; }
  }
  follow() {
    if (this.mode === 'free') this.userZoom = clamp(this.zoom, followZoom(this.view) * 0.6, maxZoom(this.view));
    this.mode = 'follow';
  }
  /** 关键时刻特写：until 为 update 时间轴上的秒数。 */
  highlight(x: number, y: number, seconds: number) { this.focus = { x, y, until: this.time + seconds }; }
  get highlighting() { return this.focus !== null && this.time < this.focus.until; }

  /** 每帧调用。dt = 秒。 */
  update(dt: number, ball: BallLike) {
    this.time += dt;
    if (this.focus && this.time >= this.focus.until) this.focus = null;
    if (this.mode === 'free') {
      this.idle += dt;
      if (this.idle >= IDLE_RESUME) this.follow();
      else return;
    }
    const k = 1 - Math.exp(-dt * SMOOTH);
    let tx: number, ty: number, tz: number;
    if (this.mode === 'full') { tx = 0; ty = 0; tz = fitZoom(this.view); }
    else if (this.focus) { tx = this.focus.x; ty = this.focus.y; tz = Math.min(maxZoom(this.view), this.userZoom * HIGHLIGHT); }
    else { tx = ball.x + ball.vx * LEAD; ty = ball.y + ball.vy * LEAD; tz = this.userZoom; }
    const kz = this.focus ? 1 - Math.exp(-dt * 6) : k;
    this.zoom += (tz - this.zoom) * kz;
    this.setCenter(this.x + (tx - this.x) * k, this.y + (ty - this.y) * k);
  }
}
