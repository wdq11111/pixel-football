// 第 4 步平衡测试（规格 squad-v1.md E 节）：用自动选阵的真实球队跑无头比赛，不出牌、不下指令。
import { Simulation } from '../../src/sim/index';
import { clubById, clubs } from '../../src/data/index';
import type { Club } from '../../src/data/index';
import { autoLineup, teamSetup } from '../../src/sim/roster';
import type { Lineup } from '../../src/sim/roster';
import type { TeamSetup } from '../../src/sim/types';

export interface Series { name: string; games: number; winA: number; draw: number; winB: number; goals: number; maxGoals: number; slowestMs: number }
export function series(name: string, make: (i: number) => [TeamSetup, TeamSetup], games: number, seed0 = 1): Series {
  const r: Series = { name, games, winA: 0, draw: 0, winB: 0, goals: 0, maxGoals: 0, slowestMs: 0 };
  for (let i = 0; i < games; i++) {
    const flip = i % 2 === 1; // 一半场次交换主客（0/1 队）
    const started = performance.now();
    const [a, b] = make(i);
    const sim = new Simulation({ seed: seed0 + i, teams: flip ? [b, a] : [a, b] });
    while (sim.state.phase !== 'finished') sim.step();
    r.slowestMs = Math.max(r.slowestMs, performance.now() - started);
    const [x, y] = flip ? [sim.state.score[1], sim.state.score[0]] : sim.state.score;
    if (x > y) r.winA++; else if (x < y) r.winB++; else r.draw++;
    r.goals += x + y;
    r.maxGoals = Math.max(r.maxGoals, x, y);
  }
  return r;
}
export const best = (club: Club): Lineup => autoLineup(club.squad, club.formation);
export const setupOf = (club: Club, lineup: Lineup = best(club)) => teamSetup(club.squad, lineup);
export const strongest = () => [...clubs].sort((a, b) => b.base - a.base)[0];
export const weakest = () => [...clubs].sort((a, b) => a.base - b.base)[0];

export function balance(games = 200) {
  const out: { series: Series; pass: boolean; rule: string }[] = [];
  const s = strongest(); const w = weakest();
  const e1 = series(`1. ${s.short} 对 ${w.short}`, () => [setupOf(s), setupOf(w)], games);
  out.push({ series: e1, pass: e1.winA / games >= 0.75, rule: '强队胜率 ≥ 75%' });
  const club = clubById('arsenal')!;
  const first = best(club);
  const reserves = autoLineup(club.squad, club.formation, first.starters, true);
  const e2 = series(`2. ${club.short} 最佳阵容 对 替补阵容`, () => [setupOf(club, first), setupOf(club, reserves)], games, 1001);
  out.push({ series: e2, pass: (e2.winA - e2.winB) / games >= 0.2, rule: '胜 − 负 ≥ 20 个百分点' });
  const chaos = structuredClone(first);
  for (const [d, f] of [[1, 8], [2, 9], [3, 10]]) [chaos.starters[d], chaos.starters[f]] = [chaos.starters[f], chaos.starters[d]];
  const e3 = series(`3. ${club.short} 最佳阵容 对 后卫前锋对调`, () => [setupOf(club, first), setupOf(club, chaos)], games, 2001);
  out.push({ series: e3, pass: (e3.winA - e3.winB) / games >= 0.2, rule: '胜 − 负 ≥ 20 个百分点' });
  const t1 = clubs.filter(c => c.tier === 1);
  let k = 0;
  const pair = () => { const i = k % t1.length; const j = (i + 1 + Math.floor(k / t1.length) % (t1.length - 1)) % t1.length; k++; return [t1[i], t1[j]]; };
  const pairs = Array.from({ length: games }, pair);
  const e4 = series('4. 第 1 档内随机配对', i => [setupOf(pairs[i][0]), setupOf(pairs[i][1])], games, 3001);
  const avg4 = e4.goals / games; const drawRate = e4.draw / games;
  out.push({ series: e4, pass: avg4 >= 2 && avg4 <= 4 && drawRate >= 0.12 && drawRate <= 0.35 && e4.maxGoals <= 8,
    rule: '场均总进球 2.0–4.0，平局率 12%–35%，单队单场 ≤ 8 球' });
  const t4 = clubs.filter(c => c.tier === 4);
  const e5 = series('5. 第 1 档 对 第 4 档', i => [setupOf(t1[i % 9]), setupOf(t4[(i * 4) % 9])], games, 4001);
  out.push({ series: e5, pass: e5.goals / games <= 5 && Math.max(e1.slowestMs, e2.slowestMs, e3.slowestMs, e4.slowestMs, e5.slowestMs) < 2000,
    rule: '场均总进球 ≤ 5.0；单场 < 2 秒' });
  return out;
}
export function describe(r: ReturnType<typeof balance>) {
  return r.map(({ series: s, pass, rule }) =>
    `${pass ? '✓' : '✗'} ${s.name}：${s.games} 场 胜 ${s.winA} 平 ${s.draw} 负 ${s.winB}（胜率 ${(s.winA * 100 / s.games).toFixed(1)}%，胜−负 ${((s.winA - s.winB) * 100 / s.games).toFixed(1)} 个百分点），场均总进球 ${(s.goals / s.games).toFixed(2)}，单队最多 ${s.maxGoals} 球，最慢 ${s.slowestMs.toFixed(0)} ms —— 目标：${rule}`).join('\n');
}
