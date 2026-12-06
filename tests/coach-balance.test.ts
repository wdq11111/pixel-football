// 规格 command-cards-v1.md 验收 10：出牌有用但不碾压；难度有区分。各 500 场。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coachSeries, describe } from './helpers/coachseries';

test('验收 10a：normal（出牌）对 cardless（只换人），胜率 − 负率在 +5 到 +30 之间', () => {
  const r = coachSeries('normal', 'cardless', 500);
  console.log(describe('normal 对 cardless', r));
  const edge = (r.wins - r.losses) * 100 / r.n;
  assert.ok(edge >= 5 && edge <= 30, `胜−负 ${edge}`);
});
