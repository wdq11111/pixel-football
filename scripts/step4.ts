// 第 4 步辅助：npm run step4 -- report 输出球队实力表到 reports/step4/clubs.txt。
import { mkdirSync, writeFileSync } from 'node:fs';
import { clubs, defaultLineup } from '../src/data/index';
import { lineupOverall, rarityOf } from '../src/sim/roster';

const cmd = process.argv[2] ?? 'report';
if (cmd === 'report') {
  const lines = ['# 36 队实力表（自动选阵首发平均总评；人数与各位置人数；稀有度分布）', ''];
  for (const c of clubs) {
    const l = defaultLineup(c);
    const n = (p: string) => c.squad.filter(x => x.pos === p).length;
    const r = (k: string) => c.squad.filter(x => rarityOf(x.overall) === k).length;
    const best = [...c.squad].sort((a, b) => b.overall - a.overall)[0];
    lines.push(`${c.tier} 档 ${c.short.padEnd(5, '　')} ${String(c.squad.length).padStart(2)} 人 门${n('GK')} 后${n('DF')} 中${n('MF')} 前${n('FW')}  首发 ${lineupOverall(c.squad, l).toFixed(1)}  传奇${r('legend')} 金${r('gold')} 银${r('silver')} 铜${r('bronze')}  最高 ${best.short} ${best.overall}`);
  }
  mkdirSync('reports/step4', { recursive: true });
  writeFileSync('reports/step4/clubs.txt', lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}
