// 规格 command-cards-v1.md 验收 9、12、13：教练 AI 出牌量、零被拒、换人上限；禁用函数；性能。
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { coachSeries, describe } from './helpers/coachseries';

test('验收 9 + 13：normal/easy 出牌量、AI 命令零被拒、换人 ≤ 5、单场 < 2 秒', () => {
  const normal = coachSeries('normal', 'normal', 100, 20);
  console.log(describe('normal 对 normal', normal));
  assert.ok(normal.playsA >= 6 && normal.playsB >= 6);
  assert.equal(normal.rejected, 0);
  assert.ok(normal.maxSubs <= 5);
  assert.equal(normal.nonFinite, 0);
  assert.ok(normal.maxOver <= 3);
  assert.ok(normal.maxMs < 2000, `最慢 ${normal.maxMs}ms`);
  const easy = coachSeries('easy', 'hard', 50);
  console.log(describe('easy 对 hard', easy));
  assert.ok(easy.playsA >= 3 && easy.playsB >= 6);
  assert.equal(easy.rejected, 0);
});

test('验收 12：src/sim 全部文件无禁用函数', () => {
  const dir = new URL('../src/sim/', import.meta.url);
  const banned = /Math\.(random|sin|cos|tan|atan2|exp|pow|log)\b|\bDate\b|performance\.now/;
  for (const file of readdirSync(dir)) {
    const text = readFileSync(new URL(file, dir), 'utf8');
    assert.ok(!banned.test(text), `${file} 含禁用函数`);
  }
});
