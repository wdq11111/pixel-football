// 第 8 步统计（规格 injury-penalty-v1.md F 节）：规则开、真实阵容、第 1–4 档轮换配对（与 polishengine 同一配对）。
import { GAME_RULES, PENALTY, Simulation, X } from '../../src/sim/index';
import { clubs } from '../../src/data/index';
import { direction } from '../../src/sim/model';
import type { Rules } from '../../src/sim/types';
import { clubSetup } from './polishengine';

export interface InjuryPenStats {
  n: number; goals: number; draws: number;
  penalties: number; penGoals: number; penSaves: number; penMisses: number; penTimeouts: number; boxViolations: number;
  injuries: number; foulInjuries: number; autoSubs: number; autoSubMissed: number; injuredPenaltyOk: boolean;
  maxTicksMs: number;
}

export function injuryPenStats(n = 200, rules: Rules = { ...GAME_RULES, autoSub: [true, true] }): InjuryPenStats {
  const byTier = [1, 2, 3, 4].map(t => clubs.filter(c => c.tier === t).map(c => c.id));
  const r: InjuryPenStats = { n, goals: 0, draws: 0, penalties: 0, penGoals: 0, penSaves: 0, penMisses: 0, penTimeouts: 0,
    boxViolations: 0, injuries: 0, foulInjuries: 0, autoSubs: 0, autoSubMissed: 0, injuredPenaltyOk: true, maxTicksMs: 0 };
  for (let seed = 1; seed <= n; seed++) {
    const a = byTier[seed % 4][seed % 9], b = byTier[(seed + 1) % 4][(seed * 5 + 2) % 9];
    const t0 = performance.now();
    const sim = new Simulation({ seed, teams: [clubSetup(a), clubSetup(b)], rules });
    const s = sim.state;
    let seen = 0;
    while (sim.step()) {
      for (; seen < s.events.length; seen++) {
        const e = s.events[seen];
        if (e.type === 'shot' && e.reason === 'penalty') {
          // 罚球那一刻（同一 tick 内）：除罚球人和防守门将外没人在禁区里，或者是超时开罚。
          r.penalties++;
          const side = direction(e.team!, s);
          const inBox = s.players.filter(p => p.onPitch && p.id !== e.player && !(p.role === 'GK' && p.team !== e.team) &&
            X - p.x * side < 16.5 && Math.abs(p.y) < 20.16);
          const award = [...s.events].reverse().find(x => x.type === 'penalty')!;
          const timeout = e.tick - award.tick >= 40 + PENALTY.wait;
          if (timeout) r.penTimeouts++;
          else if (inBox.length) r.boxViolations++;
        }
        if (e.type === 'goal' && e.reason === 'penalty') r.penGoals++;
        if (e.type === 'injury') {
          r.injuries++;
          const prev = s.events[seen - 1];
          if (prev?.type === 'foul' || s.events.slice(Math.max(0, seen - 4), seen).some(x => x.type === 'foul' && x.tick === e.tick)) r.foulInjuries++;
          const p = s.players[e.player!];
          const subs = s.events.filter(x => x.type === 'substitution' && x.team === p.team && x.tick <= e.tick).length;
          if (!p.onPitch) r.autoSubs++;
          else if (rules.autoSub?.[p.team] && subs < 5) r.autoSubMissed++;
        }
      }
    }
    r.maxTicksMs = Math.max(r.maxTicksMs, performance.now() - t0);
    // 点球被扑 / 打偏：点球射门后紧接的 save 或 goal_kick/corner。
    for (let i = 0; i < s.events.length; i++) {
      const e = s.events[i];
      if (e.type !== 'shot' || e.reason !== 'penalty') continue;
      const next = s.events.slice(i + 1).find(x => ['save', 'goal', 'out'].includes(x.type));
      if (next?.type === 'save') r.penSaves++;
      else if (next?.type === 'out') r.penMisses++;
    }
    r.goals += s.score[0] + s.score[1];
    if (s.score[0] === s.score[1]) r.draws++;
  }
  return r;
}
