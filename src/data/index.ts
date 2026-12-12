// 汇总 36 队：解析名单文本 → 估算缺省总评（规格 B6）→ 生成球员卡 → 挑 23 人（规格 A 节）。
import { clubInfo } from './clubs';
import type { ClubInfo } from './clubs';
import { tier1 } from './tier1';
import { tier2 } from './tier2';
import { tier3 } from './tier3';
import { tier4 } from './tier4';
import { ages } from './ages';
import { autoLineup, makeCard, positions, strHash } from '../sim/roster';
import type { Lineup, PlayerCard, PlayerRow, Pos, Style } from '../sim/roster';
import type { Formation } from '../sim/types';

export type { ClubInfo } from './clubs';
export interface Club extends ClubInfo { squad: PlayerCard[] }

const sources: Record<string, string> = { ...tier1, ...tier2, ...tier3, ...tier4 };

/** 解析一队名单文本。总评空的按 B6：号码 ≤ 30 为 base − 4，否则 base − 12，再加姓名哈希 −2…+2；
 *  已手工估了 ≥ 18 人的队（主力都认识），空着的一律按 base − 12（多是青训和第三门将）。 */
export function parseRows(text: string, base: number): PlayerRow[] {
  const lines = text.trim().split('\n');
  const known = lines.filter(line => (line.split('|')[3] ?? '').trim()).length;
  return lines.map(line => {
    const [num, name, pos, overall, style, short] = line.split('|').map(s => s.trim());
    if (!positions.includes(pos as Pos)) throw new RangeError(`位置不合法：${line}`);
    const number = Number(num);
    const auto = base - (number <= 30 && known < 18 ? 4 : 12) + strHash(name) % 5 - 2;
    return {
      number, name, pos: pos as Pos, overall: overall ? Number(overall) : auto,
      ...(style ? { style: style as Style } : {}), ...(short ? { short } : {}),
    };
  });
}

const need: Record<Pos, number> = { GK: 3, DF: 7, MF: 6, FW: 4 };
/** 挑 23 人：各位置先保底（门将正好 3），其余按总评从高到低补满。 */
export function pickSquad(cards: PlayerCard[]): PlayerCard[] {
  const sorted = [...cards].sort((a, b) => b.overall - a.overall || a.number - b.number);
  const chosen = new Set<PlayerCard>();
  for (const pos of positions) sorted.filter(c => c.pos === pos).slice(0, need[pos]).forEach(c => chosen.add(c));
  for (const c of sorted) if (chosen.size < 23 && c.pos !== 'GK' && !chosen.has(c)) chosen.add(c);
  return sorted.filter(c => chosen.has(c)).sort((a, b) =>
    positions.indexOf(a.pos) - positions.indexOf(b.pos) || a.number - b.number);
}

export const clubs: Club[] = clubInfo.filter(info => sources[info.id]).map(info => {
  const rows = parseRows(sources[info.id], info.base);
  const age = (r: PlayerRow) => ages[info.id]?.[r.name] ?? (r.number > 30 ? 19 : 25 + strHash(r.name) % 7 - 3);
  return { ...info, squad: pickSquad(rows.map(r => ({ ...makeCard(info.id, r), age: age(r) }))) };
});
export const clubById = (id: string) => clubs.find(c => c.id === id);
export const defaultLineup = (club: Club, formation: Formation = club.formation): Lineup => autoLineup(club.squad, formation);
