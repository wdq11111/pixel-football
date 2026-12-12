// 第 5 步真实感测试（规格 season-v1.md 验收 7）：多个赛季种子的联赛阶段 + 完整赛季统计。
import { clubById } from '../../src/data/index';
import { playRound, seasonClubs, simulateToEnd, startSeason } from '../../src/sim/campaign';
import { currentRound, table } from '../../src/sim/season';

export function realism(leagueSeeds = [101, 202, 303, 404], fullSeeds = [505, 606]) {
  const started = performance.now();
  let games = 0, goals = 0;
  const p8: number[] = [], p24: number[] = [];
  const tierRank: Record<number, number[]> = { 1: [], 2: [], 3: [], 4: [] };
  const champions: string[] = [];
  const lines: string[] = [];
  for (const seed of [...leagueSeeds, ...fullSeeds]) {
    const s = startSeason(seed, 'arsenal', 'normal');
    while ((currentRound(s) ?? 99) <= 8) playRound(s);
    const rows = table(s, seasonClubs);
    for (const f of s.fixtures.filter(x => x.round <= 8)) { games++; goals += f.result!.score[0] + f.result!.score[1]; }
    p8.push(rows[7].pts); p24.push(rows[23].pts);
    rows.forEach((r, i) => tierRank[clubById(r.id)!.tier].push(i + 1));
    lines.push(`种子 ${seed}：前 8 ${rows.slice(0, 8).map(r => `${clubById(r.id)!.short}${r.pts}`).join(' ')}；第 8 名 ${rows[7].pts} 分，第 24 名 ${rows[23].pts} 分`);
    if (fullSeeds.includes(seed)) {
      simulateToEnd(s);
      const c = clubById(s.champion!)!;
      champions.push(s.champion!);
      lines.push(`  冠军 ${c.name}（第 ${c.tier} 档，联赛阶段第 ${s.league!.indexOf(c.id) + 1} 名）`);
    }
  }
  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const r = {
    goalsPerGame: goals / games, p8: avg(p8), p24: avg(p24),
    tier1: avg(tierRank[1]), tier2: avg(tierRank[2]), tier3: avg(tierRank[3]), tier4: avg(tierRank[4]),
    championTiers: champions.map(id => clubById(id)!.tier), seconds: (performance.now() - started) / 1000,
  };
  const checks = [
    { rule: '联赛阶段场均总进球 2.2–3.8', pass: r.goalsPerGame >= 2.2 && r.goalsPerGame <= 3.8, value: r.goalsPerGame.toFixed(2) },
    { rule: '第 8 名平均积分 13–19', pass: r.p8 >= 13 && r.p8 <= 19, value: r.p8.toFixed(1) },
    { rule: '第 24 名平均积分 7–12', pass: r.p24 >= 7 && r.p24 <= 12, value: r.p24.toFixed(1) },
    { rule: '第 1 档平均名次比第 4 档靠前 ≥ 10 名', pass: r.tier4 - r.tier1 >= 10, value: `${r.tier1.toFixed(1)} 对 ${r.tier4.toFixed(1)}` },
    { rule: '冠军来自第 1–3 档', pass: r.championTiers.every(t => t <= 3), value: r.championTiers.join('、') },
  ];
  const text = [
    `# 第 5 步赛季真实感（规格 season-v1.md 验收 7）：联赛阶段种子 ${[...leagueSeeds, ...fullSeeds].join('、')}，完整赛季 ${fullSeeds.join('、')}`,
    '', ...lines, '',
    `各档平均名次：第 1 档 ${r.tier1.toFixed(1)}，第 2 档 ${r.tier2.toFixed(1)}，第 3 档 ${r.tier3.toFixed(1)}，第 4 档 ${r.tier4.toFixed(1)}`,
    '', ...checks.map(c => `${c.pass ? '通过' : '未过'}  ${c.rule}：${c.value}`), '', `用时 ${r.seconds.toFixed(0)} 秒`,
  ].join('\n');
  return { r, checks, text };
}
