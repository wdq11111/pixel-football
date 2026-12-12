// 规格 command-cards-v1.md 验收 11：双方都出牌时真实感不崩（hard 对 hard 500 场，前 100 场逐 tick 审核）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coachSeries, describe } from './helpers/coachseries';

test('验收 11：hard 对 hard', () => {
  const r = coachSeries('hard', 'hard', 500, 100);
  console.log(describe('hard 对 hard', r));
  assert.ok(r.goals >= 2.0 && r.goals <= 3.8, `场均进球 ${r.goals}`);
  const draws = r.draws * 100 / r.n;
  assert.ok(draws >= 12 && draws <= 35, `平局率 ${draws}`);
  assert.ok(r.shotsPerTeam >= 8 && r.shotsPerTeam <= 20, `单队射门 ${r.shotsPerTeam}`);
  assert.ok(r.maxTeamGoals <= 10);
  assert.equal(r.nonFinite, 0);
  assert.ok(r.maxOver <= 3, `出界 ${r.maxOver}`);
  assert.equal(r.rejected, 0);
});
