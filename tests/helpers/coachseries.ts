// 教练 AI 批量对战（规格 command-cards-v1.md 验收 9–11、13）。A 方奇数种子当客队、偶数种子当主队，抵消主客差异。
import { performance } from 'node:perf_hooks';
import { X, Y } from '../../src/sim/index';
import { presetDecks } from '../../src/sim/cards';
import type { CardId } from '../../src/sim/cards';
import type { CoachLevel } from '../../src/sim/coach';
import { Match } from '../../src/sim/match';

export interface CoachSeries {
  n: number; wins: number; draws: number; losses: number; goals: number; maxTeamGoals: number;
  shotsPerTeam: number; playsA: number; playsB: number; rejected: number; maxSubs: number;
  maxMs: number; nonFinite: number; maxOver: number;
}

const deck = (level: CoachLevel) => [...presetDecks[level === 'cardless' ? 'normal' : level]] as CardId[];

export function coachSeries(a: CoachLevel, b: CoachLevel, n: number, audit = 0): CoachSeries {
  const r: CoachSeries = { n, wins: 0, draws: 0, losses: 0, goals: 0, maxTeamGoals: 0, shotsPerTeam: 0,
    playsA: 0, playsB: 0, rejected: 0, maxSubs: 0, maxMs: 0, nonFinite: 0, maxOver: 0 };
  for (let seed = 1; seed <= n; seed++) {
    const at = (seed % 2) as 0 | 1;
    const coaches: [CoachLevel, CoachLevel] = at === 0 ? [a, b] : [b, a];
    const t0 = performance.now();
    const m = new Match({ seed, decks: [deck(coaches[0]), deck(coaches[1])], coaches });
    const s = m.sim.state;
    while (m.step()) {
      if (seed > audit) continue;
      for (const p of s.players) if (p.onPitch) {
        if (!Number.isFinite(p.x + p.y + p.vx + p.vy + p.energy)) r.nonFinite++;
        r.maxOver = Math.max(r.maxOver, Math.abs(p.x) - X, Math.abs(p.y) - Y);
      }
      if (!Number.isFinite(s.ball.x + s.ball.y + s.ball.z)) r.nonFinite++;
    }
    r.maxMs = Math.max(r.maxMs, performance.now() - t0);
    const x = s.score[at], y = s.score[1 - at];
    if (x > y) r.wins++; else if (x === y) r.draws++; else r.losses++;
    r.goals += (x + y) / n;
    r.maxTeamGoals = Math.max(r.maxTeamGoals, x, y);
    r.shotsPerTeam += (s.totals[0].shots + s.totals[1].shots) / n / 2;
    r.playsA += m.state.sides[at].plays / n;
    r.playsB += m.state.sides[1 - at].plays / n;
    r.rejected += m.state.sides[0].rejected + m.state.sides[1].rejected;
    r.maxSubs = Math.max(r.maxSubs, m.state.sides[0].subsUsed, m.state.sides[1].subsUsed);
  }
  return r;
}

export const describe = (label: string, r: CoachSeries) =>
  `${label} n=${r.n} 胜 ${(r.wins * 100 / r.n).toFixed(1)}% 平 ${(r.draws * 100 / r.n).toFixed(1)}% 负 ${(r.losses * 100 / r.n).toFixed(1)}% ` +
  `胜−负 ${((r.wins - r.losses) * 100 / r.n).toFixed(1)} 场均进球 ${r.goals.toFixed(2)} 单队射门 ${r.shotsPerTeam.toFixed(1)} ` +
  `单队最多进球 ${r.maxTeamGoals} 出牌 ${r.playsA.toFixed(1)}/${r.playsB.toFixed(1)} 被拒 ${r.rejected} 最多换人 ${r.maxSubs} ` +
  `最慢 ${r.maxMs.toFixed(0)}ms`;
