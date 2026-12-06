// 等距投影（规格 iso-pixel-v1.md B 节）。单位：世界 = 米，屏幕 = 美术像素。
export const S = 6;   // 地面：每米 S 像素
export const H = 12;  // 竖直：每米 H 像素
export const PITCH_X = 52.5;
export const PITCH_Y = 34;

export interface Point { x: number; y: number }
export const project = (x: number, y: number, z = 0): Point => ({ x: (x - y) * S, y: (x + y) * S / 2 - z * H });
/** 地面（z = 0）反投影。 */
export const unproject = (sx: number, sy: number): Point => ({ x: sx / (2 * S) + sy / S, y: sy / S - sx / (2 * S) });
/** 深度键：越大越近，越后画。 */
export const depth = (x: number, y: number) => x + y;

/** 世界矩形 [x0,x1]×[y0,y1] 投影后的屏幕包围盒（含高度 zTop）。 */
export function bounds(x0: number, x1: number, y0: number, y1: number, zTop = 0) {
  const pts = [project(x0, y0), project(x1, y0), project(x0, y1), project(x1, y1)];
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys) - zTop * H, bottom: Math.max(...ys) };
}

/** 8 个屏幕方向（0 = 屏幕正右，顺时针每 45°；2 = 正下 = 面向镜头，6 = 正上 = 背对镜头）。 */
export function screenDir(dx: number, dy: number): number {
  const p = project(dx, dy);
  const a = Math.atan2(p.y, p.x); // 屏幕坐标 y 向下，顺时针为正
  return ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
}
