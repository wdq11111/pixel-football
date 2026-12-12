// 第 7 步数值平衡（规格 polish-v1.md B3）：8 个赛季种子的联赛阶段 + 2 个完整赛季。
import { clubById } from '../../src/data/index';
import { playRound, seasonClubs, simulateToEnd, startSeason } from '../../src/sim/campaign';
import { HOME } from '../../src/sim/season';
import { currentRound, table } from '../../src/sim/season';
import { ENGINE_SCALES } from '../../src/sim/roster';

// 第 8 步：联赛阶段种子从 8 个加到 12 个（10 个赛季样本下第 4 档平均名次的抽样误差约 ±0.4，贴着 25.0 的门槛会随引擎改动来回翻）。
export function polishBalance(leagueSeeds = [101, 202, 303, 404, 707, 808, 909, 1001, 1111, 1212, 1313, 1414], fullSeeds = [505, 606]) {
  const started = performance.now();
  let games = 0, goals = 0, draws = 0, homeWins = 0, awayWins = 0;
  const p8: number[] = [], p24: number[] = [];
  const tierRank: Record<number, number[]> = { 1: [], 2: [], 3: [], 4: [] };
  const champions: string[] = [];
  const lines: string[] = [];
  for (const seed of [...leagueSeeds, ...fullSeeds]) {
    const s = startSeason(seed, 'arsenal', 'normal');
    while ((currentRound(s) ?? 99) <= 8) playRound(s);
    const rows = table(s, seasonClubs);
    for (const f of s.fixtures.filter(x => x.round <= 8)) {
      const [h, a] = f.result!.score;
      games++; goals += h + a;
      if (h === a) draws++; else if (h > a) homeWins++; else awayWins++;
    }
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
    goalsPerGame: goals / games, draws: draws / games, home: homeWins / games, away: awayWins / games,
    p8: avg(p8), p24: avg(p24),
    tier1: avg(tierRank[1]), tier2: avg(tierRank[2]), tier3: avg(tierRank[3]), tier4: avg(tierRank[4]),
    championTiers: champions.map(id => clubById(id)!.tier), seconds: (performance.now() - started) / 1000,
  };
  const pct = (x: number) => (x * 100).toFixed(1) + '%';
  const checks = [
    { rule: '联赛阶段场均进球 2.3–3.4', pass: r.goalsPerGame >= 2.3 && r.goalsPerGame <= 3.4, value: r.goalsPerGame.toFixed(2) },
    { rule: '平局 18%–32%', pass: r.draws >= 0.18 && r.draws <= 0.32, value: pct(r.draws) },
    { rule: '主队胜率 − 客队胜率 +6 到 +20 个百分点', pass: r.home - r.away >= 0.06 && r.home - r.away <= 0.20, value: `${pct(r.home)} − ${pct(r.away)}` },
    { rule: '第 1 档平均名次 ≤ 11.0', pass: r.tier1 <= 11.0, value: r.tier1.toFixed(1) },
    { rule: '第 4 档平均名次 ≥ 25.0', pass: r.tier4 >= 25.0, value: r.tier4.toFixed(1) },
    { rule: '第 8 名平均积分 13–19', pass: r.p8 >= 13 && r.p8 <= 19, value: r.p8.toFixed(1) },
    { rule: '第 24 名平均积分 7–12', pass: r.p24 >= 7 && r.p24 <= 12, value: r.p24.toFixed(1) },
    { rule: '冠军来自第 1–3 档', pass: r.championTiers.every(t => t <= 3), value: r.championTiers.join('、') },
  ];
  const text = [
    `# 第 7 步数值平衡（规格 polish-v1.md B3）：联赛阶段种子 ${[...leagueSeeds, ...fullSeeds].join('、')}，完整赛季 ${fullSeeds.join('、')}`,
    `攻防校准 进攻 ${ENGINE_SCALES.attack} / 防守 ${ENGINE_SCALES.defense}；主场优势 +${HOME.boost}`,
    '', ...lines, '',
    `各档平均名次：第 1 档 ${r.tier1.toFixed(1)}，第 2 档 ${r.tier2.toFixed(1)}，第 3 档 ${r.tier3.toFixed(1)}，第 4 档 ${r.tier4.toFixed(1)}`,
    `联赛阶段 ${games} 场：主胜 ${pct(r.home)}、平 ${pct(r.draws)}、客胜 ${pct(r.away)}`,
    '', ...checks.map(c => `${c.pass ? '通过' : '未过'}  ${c.rule}：${c.value}`), '', `用时 ${r.seconds.toFixed(0)} 秒`,
  ].join('\n');
  return { r, checks, text };
}
