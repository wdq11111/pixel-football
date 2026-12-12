// 规格 squad-v1.md 验收 6（E 节 1–5）：属性要真的影响比赛。各 200 场，约 75 秒。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { balance, describe } from './helpers/squadseries';

test('验收 6：E 节平衡目标全部达标', () => {
  const r = balance(200);
  const text = describe(r);
  assert.ok(r.every(x => x.pass), text);
});
