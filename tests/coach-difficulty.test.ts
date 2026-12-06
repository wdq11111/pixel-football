// 规格 command-cards-v1.md 验收 10b：hard 对 easy 500 场，胜率 − 负率 ≥ +5。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coachSeries, describe } from './helpers/coachseries';

test('验收 10b：hard 对 easy', () => {
  const r = coachSeries('hard', 'easy', 500);
  console.log(describe('hard 对 easy', r));
  assert.ok((r.wins - r.losses) * 100 / r.n >= 5);
});
