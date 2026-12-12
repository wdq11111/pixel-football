// 规格 polish-v1.md 验收 1：引擎 v1.1（角球、界外球、进球后走回再开球）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Simulation, hashState, replay } from '../src/sim/index';
import { engineStats } from './helpers/polishengine';

const r = engineStats(200);
console.log(`200 场：角球 ${r.corners.toFixed(2)}、界外球 ${r.throwIns.toFixed(2)}、场均进球 ${r.goals.toFixed(2)}、平局 ${(r.draws * 100).toFixed(1)}%、单队射门 ${r.shotsPerTeam.toFixed(1)}、乌龙 ${r.ownGoals}/${r.goalCount}、进球到开球 ${r.kickoffTicks.toFixed(0)} tick、瞬移 ${r.teleportGoals}/${r.goalCount}`);

test('A5：角球 6–14、界外球 10–30', () => {
  assert.ok(r.corners >= 6 && r.corners <= 14, `角球 ${r.corners}`);
  assert.ok(r.throwIns >= 10 && r.throwIns <= 30, `界外球 ${r.throwIns}`);
});

test('A5：真实阵容下进球、平局、射门仍在第 1 步范围；扑出/封堵出底线不造成乌龙', () => {
  assert.ok(r.goals >= 2.0 && r.goals <= 3.5, `场均进球 ${r.goals}`);
  assert.ok(r.draws >= 0.15 && r.draws <= 0.35, `平局 ${r.draws}`);
  assert.ok(r.shotsPerTeam >= 8 && r.shotsPerTeam <= 18, `单队射门 ${r.shotsPerTeam}`);
  assert.equal(r.ownGoals, 0);
});

test('A3/A5：进球后走回再开球：平均 80–220 tick，瞬移（单 tick > 2 米）≤ 10% 的进球', () => {
  assert.ok(r.kickoffTicks >= 80 && r.kickoffTicks <= 220, `进球到开球 ${r.kickoffTicks}`);
  assert.ok(r.teleportGoals <= r.goalCount * 0.1, `瞬移 ${r.teleportGoals}/${r.goalCount}`);
});

test('确定性：同种子两次哈希一致、重放一致', () => {
  const a = new Simulation({ seed: 77 });
  while (a.step()) { /* run */ }
  const b = replay(a.getReplay().options, a.getReplay().commands);
  while (b.step()) { /* run */ }
  assert.equal(hashState(a.state), hashState(b.state));
});
