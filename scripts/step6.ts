// 第 6 步辅助：npm run step6 -- economy 输出经济模拟报告到 reports/step6/economy.txt。
import { mkdirSync, writeFileSync } from 'node:fs';
import { economy } from '../tests/helpers/careerseries';

const cmd = process.argv[2] ?? 'economy';
if (cmd === 'economy') {
  const { text, fails } = economy();
  mkdirSync('reports/step6', { recursive: true });
  writeFileSync('reports/step6/economy.txt', text + '\n');
  console.log(text);
  if (fails.length) process.exitCode = 1;
}
