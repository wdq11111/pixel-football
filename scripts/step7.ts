// 第 7 步辅助：npm run step7 -- balance 输出数值平衡报告到 reports/step7/balance.txt（规格 polish-v1.md B3）。
import { mkdirSync, writeFileSync } from 'node:fs';
import { polishBalance } from '../tests/helpers/polishbalance';
import { engineStats } from '../tests/helpers/polishengine';

const cmd = process.argv[2] ?? 'balance';
mkdirSync('reports/step7', { recursive: true });
if (cmd === 'balance') {
  const e = engineStats(200);
  const { text, checks } = polishBalance();
  const head = `引擎 v1.1（200 场真实阵容，第 1–4 档轮换）：角球 ${e.corners.toFixed(2)}、界外球 ${e.throwIns.toFixed(2)}、场均进球 ${e.goals.toFixed(2)}、平局 ${(e.draws * 100).toFixed(1)}%、单队射门 ${e.shotsPerTeam.toFixed(1)}、进球到开球 ${e.kickoffTicks.toFixed(0)} tick、瞬移 ${e.teleportGoals}/${e.goalCount}、乌龙 ${e.ownGoals}\n\n`;
  writeFileSync('reports/step7/balance.txt', head + text + '\n');
  console.log(head + text);
  if (checks.some(c => !c.pass)) process.exitCode = 1;
}
