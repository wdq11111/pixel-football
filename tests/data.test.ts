// 规格 squad-v1.md 验收 2（数据）与验收 4（真实 36 队自动选阵）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { clubs, defaultLineup } from '../src/data/index';
import { formations } from '../src/sim/model';
import { autoLineup, fitOf, lineupOverall, lineupScore, overallOf, rolesOf, validateLineup } from '../src/sim/roster';

// 需求文档「赛季结构」表（2026/27 分档）。
const tiers: string[][] = [
  ['巴黎圣日耳曼', '拜仁', '皇马', '利物浦', '国米', '曼城', '阿森纳', '巴萨', '马竞'],
  ['阿斯顿维拉', '曼联', '多特蒙德', '罗马', '葡萄牙体育', '波尔图', '布鲁日', '埃因霍温', '皇家贝蒂斯'],
  ['费耶诺德', '里尔', '那不勒斯', 'RB 莱比锡', '比利亚雷亚尔', '顿涅茨克矿工', '加拉塔萨雷', '博德闪耀', '费内巴切'],
  ['布拉格斯拉维亚', '斯图加特', '林茨（LASK）', '科莫', '朗斯', '萨巴赫', '维京', '布拉迪斯拉发斯洛万', '雅典 AEK'],
];

test('验收 2：36 队与需求文档档位表一致', () => {
  assert.equal(clubs.length, 36);
  tiers.forEach((names, i) => assert.deepEqual(clubs.filter(c => c.tier === i + 1).map(c => c.name), names));
  assert.equal(new Set(clubs.map(c => c.id)).size, 36);
});

test('验收 2：每队人数、位置、号码、名字、总评范围', () => {
  for (const c of clubs) {
    const n = (p: string) => c.squad.filter(x => x.pos === p).length;
    assert.ok(c.squad.length >= 18 && c.squad.length <= 23, `${c.name} ${c.squad.length} 人`);
    assert.ok(n('GK') >= 2 && (c.squad.length < 23 || n('GK') === 3), `${c.name} 门将 ${n('GK')}`);
    assert.ok(n('DF') >= 6 && n('MF') >= 6 && n('FW') >= 3, `${c.name} 位置人数`);
    assert.equal(new Set(c.squad.map(p => p.number)).size, c.squad.length, `${c.name} 号码重复`);
    assert.equal(new Set(c.squad.map(p => p.name)).size, c.squad.length, `${c.name} 名字重复`);
    for (const p of c.squad) {
      assert.ok(p.number >= 1 && p.number <= 99 && p.name.trim() && p.short.trim(), `${c.name} ${p.name}`);
      assert.ok(p.overall >= 45 && p.overall <= 95, `${p.name} ${p.overall}`);
      assert.equal(overallOf(p.pos, p.attrs), p.overall);
      assert.ok(!/\s{2}|^\s|\s$/.test(p.name));
    }
  }
});

test('验收 2：第 1 档首发平均总评比第 4 档高 ≥ 8', () => {
  const avg = (tier: number) => {
    const list = clubs.filter(c => c.tier === tier).map(c => lineupOverall(c.squad, defaultLineup(c)));
    return list.reduce((a, b) => a + b, 0) / list.length;
  };
  assert.ok(avg(1) - avg(4) >= 8, `${avg(1).toFixed(1)} vs ${avg(4).toFixed(1)}`);
});

test('验收 4：36 队 × 5 阵型自动选阵合法，且任意首发↔替补/看台交换不会让位置总评之和变大超过 3', () => {
  for (const c of clubs) for (const f of formations) {
    const l = autoLineup(c.squad, f);
    assert.equal(validateLineup(c.squad, l), null, `${c.name} ${f}`);
    const score = lineupScore(c.squad, l);
    const roles = rolesOf(f);
    for (let s = 1; s < 11; s++) for (const p of c.squad) {
      if (p.pos === 'GK' || l.starters.includes(p.id) || fitOf(roles[s], p.pos) === 'no') continue;
      const t = structuredClone(l); t.starters[s] = p.id;
      assert.ok(lineupScore(c.squad, t) <= score + 3, `${c.name} ${f} 位置 ${s} 换 ${p.name}`);
    }
  }
});

test('验收 9：src/data 与 src/sim/roster.ts 无禁用函数', () => {
  for (const file of ['src/data/index.ts', 'src/data/clubs.ts', 'src/sim/roster.ts']) {
    const code = readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /Math\.(random|sin|cos|tan|atan2|exp|pow|log)\b|\bDate\b/, file);
  }
});
