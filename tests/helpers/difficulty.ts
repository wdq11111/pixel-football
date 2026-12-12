// 第 7 步 AI 难度（规格 polish-v1.md C3）：「玩家替身」= normal 教练 + 玩家默认卡组，对电脑某难度（带难度加成）。
import { presetDecks } from '../../src/sim/cards';
import type { CardId } from '../../src/sim/cards';
import type { CoachLevel } from '../../src/sim/coach';
import { Match } from '../../src/sim/match';

export interface DiffSeries { n: number; wins: number; draws: number; losses: number; goals: number; net: number }

/** a 方（教练 a、卡组 deckA、加成 boostA）对 b 方；奇数种子 a 当 1 队，偶数当 0 队。返回 a 方视角。 */
export function duel(a: { coach: CoachLevel; deck: readonly CardId[]; boost: boolean },
  b: { coach: CoachLevel; deck: readonly CardId[]; boost: boolean }, n: number, seed0 = 1): DiffSeries {
  const r: DiffSeries = { n, wins: 0, draws: 0, losses: 0, goals: 0, net: 0 };
  for (let seed = seed0; seed < seed0 + n; seed++) {
    const at = (seed % 2) as 0 | 1;
    const sides = at === 0 ? [a, b] : [b, a];
    const m = new Match({ seed, decks: [[...sides[0].deck], [...sides[1].deck]], coaches: [sides[0].coach, sides[1].coach],
      boost: [sides[0].boost, sides[1].boost] });
    while (m.step()) { /* run */ }
    const s = m.sim.state, x = s.score[at], y = s.score[1 - at];
    if (x > y) r.wins++; else if (x === y) r.draws++; else r.losses++;
    r.goals += (x + y) / n;
  }
  r.net = (r.wins - r.losses) * 100 / n;
  return r;
}

const proxy = { coach: 'normal' as CoachLevel, deck: presetDecks.player, boost: false };
const ai = (level: 'easy' | 'normal' | 'hard') => ({ coach: level as CoachLevel, deck: presetDecks[level], boost: true });
/** 电脑某难度 对 玩家替身（电脑视角胜 − 负）。 */
export const vsProxy = (level: 'easy' | 'normal' | 'hard', n = 400) => duel(ai(level), proxy, n);
/** hard 对 easy，各带难度加成。 */
export const hardVsEasy = (n = 400) => duel(ai('hard'), ai('easy'), n);
export const describeDiff = (label: string, r: DiffSeries) =>
  `${label} n=${r.n} 胜 ${(r.wins * 100 / r.n).toFixed(1)}% 平 ${(r.draws * 100 / r.n).toFixed(1)}% 负 ${(r.losses * 100 / r.n).toFixed(1)}% 胜−负 ${r.net.toFixed(1)} 场均进球 ${r.goals.toFixed(2)}`;
