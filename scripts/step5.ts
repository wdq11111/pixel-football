// 第 5 步辅助：npm run step5 -- season 输出赛季真实感报告到 reports/step5/season.txt。
import { mkdirSync, writeFileSync } from 'node:fs';
import { realism } from '../tests/helpers/seasonseries';

const cmd = process.argv[2] ?? 'season';
if (cmd === 'season') {
  const { text } = realism();
  mkdirSync('reports/step5', { recursive: true });
  writeFileSync('reports/step5/season.txt', text + '\n');
  console.log(text);
}
