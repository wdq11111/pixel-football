// 第 2 步报告：npm run step2 -- cards [种子数]，结果写到 reports/step2/。
import { mkdirSync, writeFileSync } from 'node:fs';
import { cards } from '../src/sim/cards';
import { abCard } from '../tests/helpers/cardab';

const mode = process.argv[2] ?? 'cards';
const seeds = Number(process.argv[3] ?? 100);
mkdirSync('reports/step2', { recursive: true });
if (mode === 'cards') {
  const lines = [`战术卡 A/B（每张 ${seeds} 个种子，持续卡统计 tick 600–1200，一次性卡整场循环触发）`, ''];
  for (const card of cards) {
    const r = abCard(card.id, seeds);
    const line = `${r.pass ? '达标' : '未达标'}  ${card.name}（${card.cost} 费）  ` +
      r.checks.map(c => `${c.key} ${c.base.toFixed(3)} → ${c.card.toFixed(3)}（要求 ${c.rule}）`).join('；');
    console.log(line);
    lines.push(line);
  }
  writeFileSync('reports/step2/cards.txt', lines.join('\n') + '\n');
} else {
  throw new Error('Usage: npm run step2 -- cards [seeds]');
}
