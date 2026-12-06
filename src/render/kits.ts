// 球衣与外观：把小人槽位映射到调色板颜色（规格 iso-pixel-v1.md D 节）。
import { hash, pal } from './palette';
import { SLOT_COUNT, Slot } from './sprites';

export interface Kit { name: string; shirt: [string, string, string]; shorts: [string, string]; socks: string; number: string }
export const kits = {
  blue: { name: '蓝队', shirt: ['#597EAE', '#2E53D3', '#1B3F75'], shorts: ['#FBF6E1', '#AFBEB6'], socks: '#2E53D3', number: '#FBF6E1' },
  red: { name: '红队', shirt: ['#F63226', '#B83324', '#851621'], shorts: ['#263347', '#111517'], socks: '#F63226', number: '#FBF6E1' },
  blueKeeper: { name: '蓝队门将', shirt: ['#F9D930', '#F9AF5A', '#B98C4D'], shorts: ['#111517', '#040612'], socks: '#F9D930', number: '#111517' },
  redKeeper: { name: '红队门将', shirt: ['#63AE18', '#37861C', '#1C5824'], shorts: ['#111517', '#040612'], socks: '#63AE18', number: '#111517' },
} satisfies Record<string, Kit>;
export type KitName = keyof typeof kits;
export const kitFor = (team: 0 | 1, goalkeeper: boolean): KitName =>
  team === 0 ? (goalkeeper ? 'blueKeeper' : 'blue') : (goalkeeper ? 'redKeeper' : 'red');

export const skins: [string, string][] = [['#F9AF5A', '#C86832'], ['#C86832', '#86492A'], ['#86492A', '#633C2C']];
export const hairs = ['#2D1D22', '#492820', '#946539', '#14051B'];
export const OUTLINE = '#040612';
export const SHOE = '#111517';
export const EYE = '#14051B';

export interface Look { kit: KitName; skin: number; hair: number }
export const lookFor = (team: 0 | 1, goalkeeper: boolean, playerId: number): Look => {
  const h = hash(playerId, 0x5eed);
  return { kit: kitFor(team, goalkeeper), skin: h % skins.length, hair: (h >>> 8) % hairs.length };
};
export const lookKey = (l: Look) => `${l.kit}.${l.skin}.${l.hair}`;

/** 槽位 → 调色板下标（Slot.None → 255）。 */
export function slotColors(look: Look): Uint8Array {
  const k: Kit = kits[look.kit];
  const m = new Uint8Array(SLOT_COUNT).fill(255);
  m[Slot.Outline] = pal(OUTLINE);
  m[Slot.ShirtL] = pal(k.shirt[0]); m[Slot.ShirtM] = pal(k.shirt[1]); m[Slot.ShirtD] = pal(k.shirt[2]);
  m[Slot.ShortsL] = pal(k.shorts[0]); m[Slot.ShortsD] = pal(k.shorts[1]);
  m[Slot.Socks] = pal(k.socks);
  m[Slot.SkinL] = pal(skins[look.skin][0]); m[Slot.SkinD] = pal(skins[look.skin][1]);
  m[Slot.Hair] = pal(hairs[look.hair]);
  m[Slot.Shoe] = pal(SHOE);
  m[Slot.Eye] = pal(EYE);
  return m;
}
