// 规格 career-v1.md 验收 1：引擎开场体能输入；赛果明细（B 节用）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Simulation } from '../src/sim/index';
import { teamFor, startSeason } from '../src/sim/campaign';
import { simulateGame } from '../src/sim/season';
import type { TeamSetup } from '../src/sim/types';

const season = startSeason(1, 'arsenal', 'normal');
const base = teamFor(season, 'arsenal');
const withEnergy = (setup: TeamSetup, energy: number): TeamSetup =>
  ({ ...setup, players: setup.players.map(p => ({ ...p, energy })) });

test('开场体能等于输入；越界被拒绝', () => {
  const sim = new Simulation({ seed: 3, teams: [withEnergy(base.setup, 0.6), base.setup] });
  for (let i = 0; i < 18; i++) {
    assert.equal(sim.state.players[i].energy, 0.6);
    assert.equal(sim.state.players[18 + i].energy, 1);
  }
  assert.throws(() => new Simulation({ seed: 3, teams: [withEnergy(base.setup, 0.2), base.setup] }));
  assert.throws(() => new Simulation({ seed: 3, teams: [withEnergy(base.setup, 1.1), base.setup] }));
});

test('赛果明细：上场、首发、终场体能、黄红牌、被犯规与引擎事件一致', () => {
  const other = teamFor(season, 'real');
  const { result } = simulateGame(77, [base.setup, other.setup], [base.ids, other.ids], undefined, 1);
  const d = result.detail!;
  assert.equal(d.side, 1);
  assert.equal(d.started.length, 11);
  assert.deepEqual(d.started, other.ids.slice(0, 11));
  assert.ok(d.played.length >= 11 && d.played.length <= 16);
  for (const id of d.played) assert.ok(d.energy[id] >= 0 && d.energy[id] <= 100);
  const yellows = Object.values(d.yellows).reduce((a, b) => a + b, 0);
  assert.equal(yellows, result.yellows[1]);
  assert.equal(d.reds.length, result.reds[1]);
  // 同种子再跑一次完全一致。
  assert.deepEqual(simulateGame(77, [base.setup, other.setup], [base.ids, other.ids], undefined, 1).result, result);
});

test('体能 100 对 体能 60：200 场胜 − 负 ≥ 15 个百分点', () => {
  let win = 0, loss = 0;
  const fresh = base.setup, tired = withEnergy(base.setup, 0.6);
  for (let seed = 1; seed <= 200; seed++) {
    const freshFirst = seed % 2 === 0;
    const sim = new Simulation({ seed, teams: freshFirst ? [fresh, tired] : [tired, fresh] });
    while (sim.state.phase !== 'finished') sim.step();
    const [a, b] = freshFirst ? sim.state.score : [sim.state.score[1], sim.state.score[0]];
    if (a > b) win++; else if (a < b) loss++;
  }
  const diff = (win - loss) / 2;
  console.log(`体能 100 对 60：胜 ${win} 负 ${loss}，胜−负 ${diff.toFixed(1)} 个百分点`);
  assert.ok(diff >= 15, `胜−负 ${diff}`);
});
