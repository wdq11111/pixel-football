// 规格 season-v1.md 验收 5（点球大战）与验收 6 前半（后台单场与直接跑引擎一致）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Simulation, hashState } from '../src/sim/index';
import { clubById } from '../src/data/index';
import { autoLineup, teamSetup } from '../src/sim/roster';
import { resultFromState, shootout, shootoutFromState, shootoutScore, simulateGame, BACKGROUND_RULES } from '../src/sim/season';
import type { Shootout } from '../src/sim/season';

const even: [number[], number[]] = [[70, 68, 66, 64, 62, 60, 58, 56, 54, 52, 40], [70, 68, 66, 64, 62, 60, 58, 56, 54, 52, 40]];

/** 检查一次点球大战的结构：分出胜负；前 5 轮在「已不可能追上」时立刻结束；突然死亡两边脚数相同。 */
function checkShape(s: Shootout) {
  const [a, b] = shootoutScore(s);
  assert.notEqual(a, b);
  const order = [s.first, 1 - s.first] as const;
  const seq: [number, boolean][] = [];
  const n = Math.max(s.kicks[0].length, s.kicks[1].length);
  for (let i = 0; i < n; i++) for (const t of order) if (i < s.kicks[t].length) seq.push([t, s.kicks[t][i]]);
  const goals = [0, 0], taken = [0, 0];
  seq.forEach(([t, ok], k) => {
    taken[t]++; if (ok) goals[t]++;
    const left = (x: number) => Math.max(0, 5 - taken[x]);
    const decided = taken[0] <= 5 && taken[1] <= 5
      ? goals[0] > goals[1] + left(1) || goals[1] > goals[0] + left(0)
      : taken[0] === taken[1] && goals[0] !== goals[1];
    assert.equal(decided, k === seq.length - 1, `第 ${k + 1} 脚 ${JSON.stringify(s)}`);
  });
  if (s.kicks[0].length > 5 || s.kicks[1].length > 5) assert.equal(s.kicks[0].length, s.kicks[1].length);
}

test('验收 5：点球大战确定、必分胜负、提前结束与突然死亡规则', () => {
  assert.deepEqual(shootout(9, even, [60, 60]), shootout(9, even, [60, 60]));
  let early = 0, sudden = 0;
  for (let seed = 1; seed <= 1000; seed++) {
    const s = shootout(seed, even, [60, 60]);
    checkShape(s);
    if (s.kicks[0].length + s.kicks[1].length < 10) early++;
    if (s.kicks[0].length > 5) sudden++;
  }
  assert.ok(early > 100 && sudden > 50, `提前结束 ${early}，突然死亡 ${sudden}`);
});

test('验收 5：命中率 70%–82%，射门高的一方胜率更高', () => {
  let kicks = 0, goals = 0, strongWins = 0;
  const strong = even[0].map(v => v + 15);
  for (let seed = 1; seed <= 1000; seed++) {
    const s = shootout(seed, even, [60, 60]);
    kicks += s.kicks[0].length + s.kicks[1].length;
    goals += shootoutScore(s)[0] + shootoutScore(s)[1];
    const t = shootout(seed + 5000, [strong, even[1]], [60, 60]);
    if (shootoutScore(t)[0] > shootoutScore(t)[1]) strongWins++;
  }
  const rate = goals / kicks;
  assert.ok(rate >= 0.7 && rate <= 0.82, `命中率 ${rate}`);
  assert.ok(strongWins > 550, `强队胜 ${strongWins}/1000`);
});

test('验收 6：后台单场与直接跑引擎一致；结果字段正确；点球按需追加', () => {
  const [h, a] = [clubById('inter')!, clubById('porto')!];
  const lineups = [autoLineup(h.squad, h.formation), autoLineup(a.squad, a.formation)];
  const setups = [teamSetup(h.squad, lineups[0]), teamSetup(a.squad, lineups[1])] as const;
  const ids = [[...lineups[0].starters, ...lineups[0].bench], [...lineups[1].starters, ...lineups[1].bench]] as const;
  const bg = simulateGame(123, setups, ids, () => true);
  const sim = new Simulation({ seed: 123, teams: setups, rules: BACKGROUND_RULES });
  while (sim.state.phase !== 'finished') sim.step();
  assert.equal(bg.hash, hashState(sim.state));
  assert.deepEqual(bg.result.score, sim.state.score);
  assert.equal(bg.result.scorers[0].length, sim.state.score[0]);
  assert.equal(bg.result.scorers[1].length, sim.state.score[1]);
  for (const id of bg.result.scorers[0]) assert.ok(ids[0].includes(id));
  assert.ok(bg.result.pens);
  assert.deepEqual(bg.result.pens!.kicks, shootoutFromState(sim.state).kicks);
  // 主客对调（玩家是客队、引擎 0 队时）：比分与点球按主客翻转。
  const flipped = resultFromState(sim.state, ids, 1, () => true);
  assert.deepEqual(flipped.score, [sim.state.score[1], sim.state.score[0]]);
  assert.deepEqual(flipped.pens!.kicks, [bg.result.pens!.kicks[1], bg.result.pens!.kicks[0]]);
  assert.equal(flipped.pens!.first, 1 - bg.result.pens!.first);
  assert.equal(simulateGame(123, setups, ids).result.pens, undefined);
});
