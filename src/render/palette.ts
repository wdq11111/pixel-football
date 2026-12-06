// 48 色调色板（assets/pixel/palette.json）。画面缓冲区里只允许出现这些颜色（规格 iso-pixel-v1.md C、G 节）。
import data from '../../assets/pixel/palette.json';

export const PALETTE: readonly string[] = data.colors.map(c => c.toUpperCase());
export const TRANSPARENT = 255;
/** 颜色 → 下标；不在调色板里就抛错，防止手滑写出调色板外的颜色。 */
export function pal(hex: string): number {
  const i = PALETTE.indexOf(hex.toUpperCase());
  if (i < 0) throw new Error(`颜色 ${hex} 不在调色板里`);
  return i;
}
export const rgb = (index: number): [number, number, number] => {
  const h = PALETTE[index];
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
};
/** 整数哈希（代替 Math.random，保证画面可复现）。返回 0..2^32-1。 */
export function hash(...values: number[]): number {
  let h = 0x811c9dc5;
  for (const v of values) {
    h ^= v | 0;
    h = Math.imul(h, 0x01000193);
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
  }
  return h >>> 0;
}
