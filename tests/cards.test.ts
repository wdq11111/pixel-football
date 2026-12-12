// 规格 command-cards-v1.md 验收 7：24 张战术卡逐张 A/B（各 100 个种子，同种子对照）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cards } from '../src/sim/cards';
import { abCard } from './helpers/cardab';

for (const card of cards) {
  test(`验收 7：${card.name}（${card.id}）`, () => {
    const r = abCard(card.id, 100);
    const text = r.checks.map(c => `${c.key} ${c.base.toFixed(3)}→${c.card.toFixed(3)} 要求 ${c.rule}`).join('；');
    console.log(`${card.name}: ${text}`);
    assert.ok(r.pass, `${card.name} 未达标：${text}`);
  });
}
