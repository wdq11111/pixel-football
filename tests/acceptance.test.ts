// 规格 engine-v1.md 验收 3、4、5、7、8、9 的自动断言（1、2、6 在 sim.test.ts）。
// 场数与规格一致，整个文件约 2 分钟；任何一条不达标都会让 npm test 失败。
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { Simulation, X, Y } from '../src/sim/index';
import type { Command, Level, Tactics } from '../src/sim/index';

const tactic = (field: string, value: string): Command =>
  ({ team: 0, targetTick: 0, type: 'setTactic', field, value }) as Command;

interface Series {
  n: number; wins: number; draws: number; goals: number; maxTeamGoals: number;
  shotsPerTeam: number; control: number; tackles: number; energy: number; defenderX: number;
  maxOver: number; unmatchedOuts: number; nonFinite: number; maxMs: number;
}

function series(count: number, means: [number, number], command?: Command, audit = false): Series {
  const r: Series = { n: count, wins: 0, draws: 0, goals: 0, maxTeamGoals: 0, shotsPerTeam: 0, control: 0,
    tackles: 0, energy: 0, defenderX: 0, maxOver: 0, unmatchedOuts: 0, nonFinite: 0, maxMs: 0 };
  for (let seed = 1; seed <= count; seed++) {
    const t0 = performance.now();
    const sim = new Simulation({ seed, means });
    if (command) sim.queueCommand(command);
    const { state } = sim;
    while (sim.step()) {
      if (!audit) continue;
      for (const p of state.players) if (p.onPitch) {
        if (!Number.isFinite(p.x + p.y + p.vx + p.vy + p.energy + p.tx + p.ty)) r.nonFinite++;
        r.maxOver = Math.max(r.maxOver, Math.abs(p.x) - X, Math.abs(p.y) - Y);
      }
      const b = state.ball;
      if (!Number.isFinite(b.x + b.y + b.z + b.vx + b.vy + b.vz)) r.nonFinite++;
    }
    r.maxMs = Math.max(r.maxMs, performance.now() - t0);
    if (audit) {
      let pending: (typeof state.events)[number] | undefined;
      for (const e of state.events) {
        if (e.type === 'out') { if (pending) r.unmatchedOuts++; pending = e; }
        else if (pending && e.type === pending.restart && e.tick === pending.tick && e.team === pending.team) pending = undefined;
      }
      if (pending) r.unmatchedOuts++;
    }
    const [a, b] = state.score;
    const [home, away] = sim.getStats();
    r.wins += Number(a > b); r.draws += Number(a === b);
    r.goals += a + b; r.maxTeamGoals = Math.max(r.maxTeamGoals, a, b);
    r.shotsPerTeam += (home.shots + away.shots) / 2;
    r.control += home.possession; r.tackles += home.attackingHalfTackles;
    r.energy += home.energyUsed / 11; r.defenderX += home.meanDefenderX;
  }
  for (const k of ['shotsPerTeam', 'control', 'tackles', 'energy', 'defenderX'] as const) r[k] /= count;
  return r;
}

test('验收 3+7：均值相同两队 1000 场的真实感与稳定性', () => {
  const r = series(1000, [65, 65], undefined, true);
  const goals = r.goals / r.n, draw = r.draws / r.n;
  console.log(`equal goals=${goals.toFixed(3)} draw=${(draw * 100).toFixed(1)}% shots/team=${r.shotsPerTeam.toFixed(2)} maxTeamGoals=${r.maxTeamGoals} maxOver=${r.maxOver.toFixed(3)} maxMs=${r.maxMs.toFixed(0)}`);
  assert(goals >= 2.0 && goals <= 3.5, `场均总进球 ${goals}`);
  assert(draw >= 0.15 && draw <= 0.35, `平局率 ${draw}`);
  assert(r.shotsPerTeam >= 8 && r.shotsPerTeam <= 18, `单队场均射门 ${r.shotsPerTeam}`);
  assert(r.maxTeamGoals <= 10, `单队最多进球 ${r.maxTeamGoals}`);
  assert.equal(r.nonFinite, 0);
  assert(r.maxOver <= 3, `球员出界 ${r.maxOver} 米`);
  assert.equal(r.unmatchedOuts, 0);
});

test('验收 4：强队（均值高 15）1000 场胜率 ≥ 65%', () => {
  const r = series(1000, [80, 65]);
  console.log(`strength homeWin=${(r.wins * 100 / r.n).toFixed(1)}%`);
  assert(r.wins / r.n >= 0.65);
});

test('验收 5a：possession 控球率比 counter 高 ≥ 5 个百分点', () => {
  const style = (v: Tactics['style']) => tactic('style', v);
  const a = series(500, [65, 65], style('possession')), b = series(500, [65, 65], style('counter'));
  console.log(`possession ${a.control.toFixed(2)} vs counter ${b.control.toFixed(2)}`);
  assert(a.control - b.control >= 5);
});

test('验收 5b：高位逼抢抢断更多、体能消耗更大；单场耗时 < 2 秒（验收 9）', () => {
  const press = (v: Level) => tactic('pressing', v);
  const a = series(500, [65, 65], press('high')), b = series(500, [65, 65], press('low'));
  console.log(`press tackles ${a.tackles.toFixed(2)} vs ${b.tackles.toFixed(2)}, energy ${a.energy.toFixed(1)} vs ${b.energy.toFixed(1)}, maxMs ${a.maxMs.toFixed(0)}/${b.maxMs.toFixed(0)}`);
  assert(a.tackles > b.tackles);
  assert(a.energy > b.energy);
  assert(a.maxMs < 2000 && b.maxMs < 2000, `单场最慢 ${Math.max(a.maxMs, b.maxMs)} ms`);
});

test('验收 5c：defensiveLine high 后卫平均 x 比 low 靠前 ≥ 8 米', () => {
  const line = (v: Level) => tactic('defensiveLine', v);
  const a = series(500, [65, 65], line('high')), b = series(500, [65, 65], line('low'));
  console.log(`line high ${a.defenderX.toFixed(2)} low ${b.defenderX.toFixed(2)}`);
  assert(a.defenderX - b.defenderX >= 8);
});

test('验收 9：单场耗时中位数 < 0.5 秒（不受机器偶发停顿影响的稳定指标）', () => {
  const times: number[] = [];
  for (let seed = 1; seed <= 41; seed++) {
    const t0 = performance.now();
    const sim = new Simulation({ seed });
    while (sim.step()) { /* run to full time */ }
    times.push(performance.now() - t0);
  }
  times.sort((x, y) => x - y);
  console.log(`median=${times[20].toFixed(1)}ms max=${times[40].toFixed(1)}ms`);
  assert(times[20] < 500);
});

test('验收 8：src/sim 不含禁用函数', () => {
  const banned = /Math\.(random|sin|cos|tan|atan2|exp|pow|log)\b|\bDate\b/;
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(f =>
    statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : f.endsWith('.ts') ? [join(dir, f)] : []);
  for (const file of walk('src/sim')) {
    const code = readFileSync(file, 'utf8').split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
    assert.equal(banned.test(code), false, `${file} 含禁用函数`);
  }
});
