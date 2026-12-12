// 用真实 36 队数据驱动赛季（规格 season-v1.md E 节）：建赛季、生成两队阵容、后台模拟场次。
// 纯逻辑，遵守 src/sim 的确定性禁令。
import { clubById, clubs } from '../data/index';
import { autoLineup, teamSetup } from './roster';
import type { Lineup } from './roster';
import type { TeamSetup } from './types';
import {
  currentRound, fixtureSeed, fixtureSetups, needsPens, newSeason, pending, record, simulateGame,
} from './season';
import type { Fixture, Result, Season, SeasonLevel } from './season';

export const seasonClubs = clubs.map(c => ({ id: c.id, tier: c.tier, country: c.country }));
export const clubIds = clubs.map(c => c.id);
export const startSeason = (seed: number, club: string, level: SeasonLevel) => newSeason(seasonClubs, seed, club, level);

const aiLineups = new Map<string, Lineup>();
/** 电脑球队阵容：自动选阵 + 常用阵型（缓存）。 */
export function aiLineup(id: string): Lineup {
  let l = aiLineups.get(id);
  if (!l) { const c = clubById(id)!; l = autoLineup(c.squad, c.formation); aiLineups.set(id, l); }
  return l;
}
/** 一队的引擎设置和 18 人卡片 id。玩家球队用 playerLineup（给了的话）。 */
export function teamFor(s: Season, id: string, playerLineup?: Lineup): { setup: TeamSetup; ids: string[]; lineup: Lineup } {
  const lineup = id === s.club && playerLineup ? playerLineup : aiLineup(id);
  return { setup: teamSetup(clubById(id)!.squad, lineup), ids: [...lineup.starters, ...lineup.bench], lineup };
}
/** 后台模拟一场（0 队 = 主队）。 */
export function simulateFixture(s: Season, f: Fixture, playerLineup?: Lineup): Result {
  const h = teamFor(s, f.home, playerLineup), a = teamFor(s, f.away, playerLineup);
  return simulateGame(fixtureSeed(s, f), fixtureSetups(f, h.setup, a.setup), [h.ids, a.ids], needsPens(s, f)).result;
}
/** 模拟当前轮次所有未赛场次（含玩家那场）并推进。返回模拟的场数。 */
export function playRound(s: Season, playerLineup?: Lineup): number {
  const list = pending(s);
  for (const f of list) record(s, seasonClubs, f.id, simulateFixture(s, f, playerLineup));
  return list.length;
}
/** 一直模拟到赛季结束。 */
export function simulateToEnd(s: Season, playerLineup?: Lineup) {
  while (currentRound(s) !== null) playRound(s, playerLineup);
}
