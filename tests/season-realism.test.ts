// 规格 season-v1.md 验收 7：赛季真实感（6 个联赛阶段 + 2 个完整赛季，约 35 秒）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { realism } from './helpers/seasonseries';

test('验收 7：赛季真实感', () => {
  const { checks, text } = realism();
  for (const c of checks) assert.ok(c.pass, `${c.rule}：${c.value}\n${text}`);
});
