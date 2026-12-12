// 球衣与外观：把小人槽位映射到调色板颜色（规格 iso-pixel-v1.md D 节）。
import { hash, pal, rgb } from './palette';
import { SLOT_COUNT, Slot } from './sprites';
import { clubKits, families, keeperFamilies } from '../data/kits';
import type { Family, KitSpec } from '../data/kits';

export interface Kit { name: string; shirt: [string, string, string]; shorts: [string, string]; socks: string; number: string }
export const kits = {
  blue: { name: '蓝队', shirt: ['#597EAE', '#2E53D3', '#1B3F75'], shorts: ['#FBF6E1', '#AFBEB6'], socks: '#2E53D3', number: '#FBF6E1' },
  red: { name: '红队', shirt: ['#F63226', '#B83324', '#851621'], shorts: ['#263347', '#111517'], socks: '#F63226', number: '#FBF6E1' },
  blueKeeper: { name: '蓝队门将', shirt: ['#F9D930', '#F9AF5A', '#B98C4D'], shorts: ['#111517', '#040612'], socks: '#F9D930', number: '#111517' },
  redKeeper: { name: '红队门将', shirt: ['#63AE18', '#37861C', '#1C5824'], shorts: ['#111517', '#040612'], socks: '#63AE18', number: '#111517' },
} as Record<string, Kit>;
export type KitName = string;

/** 本场 4 套球衣（键都在 kits 里）：主队、客队、主队门将、客队门将。 */
export interface MatchKits { home: KitName; away: KitName; homeKeeper: KitName; awayKeeper: KitName }
const defaultKits: MatchKits = { home: 'blue', away: 'red', homeKeeper: 'blueKeeper', awayKeeper: 'redKeeper' };
let current: MatchKits = defaultKits;
export const matchKits = () => current;
export function setMatchKits(k: MatchKits | null) {
  for (const key of Object.values(k ?? defaultKits)) if (!kits[key]) throw new Error(`没有球衣 ${key}`);
  current = k ?? defaultKits;
}
export const kitFor = (team: 0 | 1, goalkeeper: boolean): KitName =>
  team === 0 ? (goalkeeper ? current.homeKeeper : current.home) : (goalkeeper ? current.awayKeeper : current.away);

// —— 36 队球衣（规格 squad-v1.md D 节）——
const LIGHT: Family[] = ['white', 'yellow', 'grey', 'sky', 'orange'];
export function kitFromSpec(name: string, [shirt, shorts, socks]: KitSpec): Kit {
  const f = families[shirt];
  const s = families[shorts];
  return {
    name, shirt: [f[0], f[1], f[2]], shorts: [s[1] === families.white[1] ? s[0] : s[1], s[2]], socks: families[socks][1],
    number: LIGHT.includes(shirt) ? '#111517' : '#FBF6E1',
  };
}
for (const [club, k] of Object.entries(clubKits)) {
  kits[`${club}.home`] = kitFromSpec(`${club} 主场`, k.home);
  kits[`${club}.away`] = kitFromSpec(`${club} 客场`, k.away);
}
kits['third.white'] = kitFromSpec('第三套白', ['white', 'white', 'white']);
kits['third.black'] = kitFromSpec('第三套黑', ['black', 'black', 'black']);
for (const f of keeperFamilies) kits[`keeper.${f}`] = kitFromSpec(`门将${f}`, [f, 'black', f]);

/** 两个颜色的 RGB 欧氏距离。 */
export function colorDistance(a: string, b: string): number {
  const [x, y] = [rgb(pal(a)), rgb(pal(b))];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
export const CLASH = 120;
const mid = (key: KitName) => kits[key].shirt[1];
/** 撞色处理：主队穿主场；客队主场撞色换客场，仍撞换第三套；门将挑第一个与双方场上上衣及对方门将都不撞的。 */
export function resolveKits(homeClub: string, awayClub: string): MatchKits {
  const home = `${homeClub}.home`;
  const far = (key: KitName) => colorDistance(mid(home), mid(key)) >= CLASH;
  const away = [`${awayClub}.home`, `${awayClub}.away`].find(far)
    ?? (colorDistance(mid(home), mid('third.white')) >= colorDistance(mid(home), mid('third.black')) ? 'third.white' : 'third.black');
  const keeper = (avoid: KitName[]) => keeperFamilies.map(f => `keeper.${f}`)
    .find(k => avoid.every(a => colorDistance(mid(k), mid(a)) >= CLASH))!;
  const homeKeeper = keeper([home, away]);
  const awayKeeper = keeper([home, away, homeKeeper]);
  return { home, away, homeKeeper, awayKeeper };
}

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
