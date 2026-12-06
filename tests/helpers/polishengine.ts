// 第 7 步引擎 v1.1 统计（规格 polish-v1.md A5）：真实阵容、第 1–4 档轮换配对。
import { Simulation } from '../../src/sim/index';
import { clubs } from '../../src/data/index';
import { teamSetup, autoLineup } from '../../src/sim/roster';
import type { TeamSetup } from '../../src/sim/types';

const setups = new Map<string, TeamSetup>();
export function clubSetup(id: string): TeamSetup {
  let s = setups.get(id);
  if (!s) {
    const c = clubs.find(x => x.id === id)!;
    s = teamSetup(c.squad, autoLineup(c.squad, c.formation));
    setups.set(id, s);
  }
  return s;
}

export interface EngineStats {
  n: number; corners: number; throwIns: number; goals: number; draws: number; shotsPerTeam: number;
  ownGoals: number; goalCount: number; kickoffTicks: number; teleportGoals: number; maxSnap: number;
}

/** 种子 1–n；第 i 场 = 第 (i mod 4) 档某队对第 ((i+1) mod 4) 档某队。 */
export function engineStats(n = 200): EngineStats {
  const byTier = [1, 2, 3, 4].map(t => clubs.filter(c => c.tier === t).map(c => c.id));
  const r: EngineStats = { n, corners: 0, throwIns: 0, goals: 0, draws: 0, shotsPerTeam: 0, ownGoals: 0,
    goalCount: 0, kickoffTicks: 0, teleportGoals: 0, maxSnap: 0 };
  for (let seed = 1; seed <= n; seed++) {
    const a = byTier[seed % 4][seed % 9], b = byTier[(seed + 1) % 4][(seed * 5 + 2) % 9];
    const sim = new Simulation({ seed, teams: [clubSetup(a), clubSetup(b)] });
    const s = sim.state;
    let goalAt = -1, teleported = false, seen = 0;
    let prev = s.players.map(p => [p.x, p.y]);
    while (sim.step()) {
      for (; seen < s.events.length; seen++) {
        const e = s.events[seen];
        if (e.type === 'goal') {
          r.goalCount++;
          if (s.players[e.player!]?.team !== e.team) r.ownGoals++;
          goalAt = e.tick; teleported = false;
        }
        if (e.type === 'kickoff' && goalAt >= 0 && e.tick === goalAt) {
          // 旧引擎：进球那一 tick 直接摆位开球。
        }
      }
      if (goalAt >= 0) {
        for (const p of s.players) if (p.onPitch) {
          const d = Math.hypot(p.x - prev[p.id][0], p.y - prev[p.id][1]);
          if (d > 1.5) { teleported = true; r.maxSnap = Math.max(r.maxSnap, d); }
        }
        if (s.restart === null && s.tick > goalAt + 1) {
          r.kickoffTicks += s.tick - goalAt;
          if (teleported) r.teleportGoals++;
          goalAt = -1;
        }
      }
      prev = s.players.map(p => [p.x, p.y]);
    }
    for (const e of s.events) if (e.type === 'out') {
      if (e.restart === 'corner') r.corners++;
      if (e.restart === 'throw_in') r.throwIns++;
    }
    r.goals += s.score[0] + s.score[1];
    if (s.score[0] === s.score[1]) r.draws++;
    r.shotsPerTeam += (s.totals[0].shots + s.totals[1].shots) / 2;
  }
  return {
    ...r, corners: r.corners / n, throwIns: r.throwIns / n, goals: r.goals / n, draws: r.draws / n,
    shotsPerTeam: r.shotsPerTeam / n, kickoffTicks: r.goalCount ? r.kickoffTicks / r.goalCount : 0,
  };
}
