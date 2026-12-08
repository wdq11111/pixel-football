// 年龄、成长衰退、退役与青训（规格 age-v1.md B、C 节）。
// 纯逻辑，遵守 src/sim 的确定性禁令。赛季结束时由 flow.ts 的 nextSeason 调用 seasonAging。
import { clubById, clubs } from '../data/index';
import { random } from './model';
import { makeCard, styles } from './roster';
import type { PlayerCard, Pos, Style } from './roster';
import { rngOf } from './season';
import type { Career, YouthRow } from './career';
import {
  baseCard, careerSeed, cardIn, freshState, isRetired, MAX_SQUAD, registerYouth, RETIRED, squadIds,
} from './career';

/** B1 成长表：[年龄上限, 总评变化]。 */
export const GROWTH: readonly [number, number][] = [[19, 3], [21, 2], [23, 1], [28, 0], [30, -1], [32, -2], [34, -3], [999, -4]];
/** B2 退役概率（百分比），38 岁及以上必退。 */
export const RETIRE: Record<number, number> = { 34: 15, 35: 35, 36: 55, 37: 75 };
export const OVERALL_RANGE = { min: 45, max: 94 };
/** C 身价年龄系数（百分比）。 */
export function ageFactor(age: number): number {
  return age <= 21 ? 125 : age <= 25 ? 110 : age <= 29 ? 100 : age <= 31 ? 80 : age <= 33 ? 60 : 40;
}
export const growthOf = (age: number) => GROWTH.find(([max]) => age <= max)![1];
export const retireChance = (age: number) => (age >= 38 ? 100 : RETIRE[age] ?? 0);

// 青训新人名字（内置姓名表，组合生成；不对应真实球员）。
const FIRST = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'R', 'S', 'T', 'V', 'Y', 'Z'];
const LAST = [
  'Moreau', 'Kessler', 'Varga', 'Lindqvist', 'Okafor', 'Romano', 'Duarte', 'Novak', 'Brandt', 'Castell',
  'Ferreira', 'Halvorsen', 'Jansen', 'Kowal', 'Laurent', 'Mertens', 'Nyberg', 'Ortega', 'Petrov', 'Quinn',
  'Rossi', 'Santos', 'Tanaka', 'Ulrich', 'Vidal', 'Weber', 'Yilmaz', 'Zielinski', 'Abara', 'Bianchi',
  'Costa', 'Dorsey', 'Eriksen', 'Fontaine', 'Gallo', 'Horvat', 'Ibarra', 'Jovic', 'Keller', 'Lozano',
  'Marić', 'Navas', 'Olsen', 'Pereira', 'Reyes', 'Silva', 'Toure', 'Vieira', 'Wolff', 'Zanetti',
];
const NEED: Record<Pos, number> = { GK: 2, DF: 6, MF: 5, FW: 3 };

/** 本季这名球员的总评变化（含随机）。 */
function change(age: number, r: number) {
  return growthOf(age) + (r < 0.25 ? -1 : r < 0.75 ? 0 : 1);
}

/** 生成一名青训新人并加入 club（玩家球队会建状态）。 */
function addYouth(c: Career, club: string, pos: Pos, offset: number, rng: { rng: number }, k: number): string {
  const info = clubById(club)!;
  const taken = new Set(squadIds(c, club).map(id => cardIn(c, id).number));
  let number = 30 + Math.floor(random(rng) * 20);
  while (taken.has(number)) number = number >= 99 ? 31 : number + 1;
  const overall = Math.max(OVERALL_RANGE.min, Math.min(OVERALL_RANGE.max, info.base + offset + Math.floor(random(rng) * 7) - 3));
  const list = styles[pos] as readonly Style[];
  const style = list[Math.floor(random(rng) * list.length)];
  const name = `${FIRST[Math.floor(random(rng) * FIRST.length)]}. ${LAST[Math.floor(random(rng) * LAST.length)]}`;
  const age = 17 + (random(rng) < 0.5 ? 0 : 1);
  // 青训新人从下一季开始存在：season = 下一季序号。
  const row: YouthRow = { club, number, name, pos, style, overall, age, season: c.seasonNo + 1 };
  const id = `y${c.seed.toString(36)}-${c.seasonNo + 1}-${club}-${k}`;
  (c.youth ??= {})[id] = row;
  registerYouth(id, row);
  c.owners[id] = club;
  if (club === c.club) c.players[id] = freshState();
  return id;
}

export interface AgingReport { retired: number; youth: number; lines: string[] }

/** B 节：赛季结束时全世界球员成长/衰退、退役、青训补人。在 seasonNo++ 之前调用（年龄按刚结束的赛季算）。 */
export function seasonAging(c: Career): AgingReport {
  const rng = rngOf(careerSeed(c, 'aging'));
  const lines: string[] = [];
  const grow: string[] = [];
  const out: { id: string; club: string; pos: Pos }[] = [];
  c.ratings ??= {};
  for (const info of clubs) {
    for (const id of squadIds(c, info.id)) {
      const card = cardIn(c, id);
      const age = card.age!;
      // 每人固定抽 3 个数（成长、退役、备用），保证结果与遍历中途的变化无关。
      const r0 = random(rng), r1 = random(rng);
      random(rng);
      if (r1 * 100 < retireChance(age)) {
        out.push({ id, club: info.id, pos: card.pos });
        continue;
      }
      const d = change(age, r0);
      const base = c.ratings[id] ?? baseCard(id)!.overall;
      const next = Math.max(OVERALL_RANGE.min, Math.min(OVERALL_RANGE.max, base + d));
      if (next === baseCard(id)!.overall) delete c.ratings[id]; else c.ratings[id] = next;
      if (info.id === c.club && next !== base) grow.push(`${card.short}（${age} 岁）${next > base ? '+' : ''}${next - base} → ${next}`);
    }
  }
  let k = 0;
  for (const o of out) {
    const card = cardIn(c, o.id);
    c.owners[o.id] = RETIRED;
    delete c.numbers[o.id];
    if (o.club === c.club) {
      delete c.players[o.id];
      lines.push(`${card.short} 退役（${card.age} 岁）`);
    }
    const y = addYouth(c, o.club, o.pos, -14, rng, k++);
    if (o.club === c.club) { const n = cardIn(c, y); lines.push(`青训新人 ${n.short}（${posLabel[n.pos]}，${(n.age ?? 17) + 1} 岁，总评 ${n.overall}）加入`); }
  }
  // 玩家球队每季多一名青训新星（缺哪个位置补哪个，名单满了不给）。
  if (squadIds(c, c.club).length < MAX_SQUAD) {
    const squad = squadIds(c, c.club).map(id => cardIn(c, id));
    const pos = (['GK', 'DF', 'MF', 'FW'] as Pos[]).map(p => [p, squad.filter(x => x.pos === p).length / NEED[p]] as const)
      .sort((a, b) => a[1] - b[1])[0][0];
    const y = addYouth(c, c.club, pos, -10, rng, k++);
    const n = cardIn(c, y);
    lines.push(`青训新星 ${n.short}（${posLabel[n.pos]}，${(n.age ?? 17) + 1} 岁，总评 ${n.overall}）加入`);
  }
  if (grow.length) lines.push(`成长与下滑：${grow.join('；')}`);
  return { retired: out.length, youth: k, lines };
}
const posLabel: Record<Pos, string> = { GK: '门将', DF: '后卫', MF: '中场', FW: '前锋' };

export type { PlayerCard };
export { isRetired };
