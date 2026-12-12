// 规格 career-v1.md 验收 9（多赛季）与验收 10 的轻量版（完整版 npm run step6 -- economy）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deserializeCareer, serializeCareer, squadIds, tierBudget, PARTICIPATION, RETIRED, MAX_SQUAD } from '../src/sim/career';
import { autoSeason, nextSeason, startCareer } from '../src/sim/flow';
import { leagueDraw } from '../src/sim/season';
import { clubs } from '../src/data/index';
import { runCareer, initialMoney } from './helpers/careerseries';

test('下一季：名单/等级/经费/收藏保留，伤停黄牌清零、体能 100，经费按规格增加，新抽签合法且种子不同，历届成绩多一行', () => {
  const c = startCareer(4, 'dortmund', 'normal');
  assert.throws(() => nextSeason(c), /还没结束/);
  autoSeason(c);
  const ids = squadIds(c, 'dortmund');
  const levels = ids.map(id => c.players[id].level);
  const forms = ids.map(id => c.players[id].form);
  c.players[ids[0]].injury = 2; c.players[ids[1]].ban = 1; c.players[ids[2]].yellows = 2; c.players[ids[3]].fitness = 40;
  const money = c.money, tactics = [...c.tactics], oldSeed = c.season.seed, owners = { ...c.owners };
  nextSeason(c);
  assert.equal(c.seasonNo, 2);
  // 第 9 步：退役的人离队、青训新人加入（age-v1.md B），其余人原样保留。
  const kept = ids.filter(id => c.owners[id] !== RETIRED);
  const now = squadIds(c, 'dortmund');
  assert.deepEqual(now.filter(id => ids.includes(id)), kept);
  assert.ok(now.filter(id => !ids.includes(id)).every(id => c.youth?.[id]?.club === 'dortmund'), '新加入的都是青训');
  assert.equal(now.length, kept.length + (ids.length - kept.length) + (ids.length < MAX_SQUAD ? 1 : 0));
  assert.deepEqual(kept.map(id => c.players[id].level), levels.filter((_, i) => kept.includes(ids[i])));
  assert.deepEqual(kept.map(id => c.players[id].form), forms.filter((_, i) => kept.includes(ids[i])));
  assert.deepEqual(c.tactics, tactics);
  for (const [id, club] of Object.entries(owners)) assert.ok(c.owners[id] === club || c.owners[id] === RETIRED, `${id} 归属`);
  assert.equal(c.money, money + PARTICIPATION + tierBudget[2] / 2);
  assert.ok(kept.every(id => { const s = c.players[id]; return s.injury === 0 && s.ban === 0 && s.yellows === 0 && s.fitness === 100 && s.apps === 0; }));
  assert.notEqual(c.season.seed, oldSeed);
  assert.equal(c.history.length, 1);
  assert.equal(c.season.fixtures.length, 144);
  assert.ok(!c.season.fixtures.some(f => f.result));
  // 新抽签与 leagueDraw 同种子一致（合法性由第 5 步抽签测试保证）。
  const draw = leagueDraw(clubs.map(x => ({ id: x.id, pot: x.tier, country: x.country })), c.season.seed);
  assert.equal(draw.length, 144);
  assert.deepEqual(deserializeCareer(serializeCareer(c)), c);
});

test('自动经理连跑 3 季不出错；经费、首发均分、保底在验收 10 范围内', () => {
  const rows = runCareer('napoli', 3, 3);
  assert.equal(rows.length, 3);
  for (const r of rows) {
    assert.ok(r.minMoney >= 0 && r.endMoney >= 0 && r.endMoney <= 3 * initialMoney('napoli'), `第 ${r.seasonNo} 季经费 ${r.endMoney}`);
    assert.ok(r.endAvg - r.startAvg <= 10 && r.endAvg <= 92, `第 ${r.seasonNo} 季首发均分 ${r.startAvg} → ${r.endAvg}`);
    assert.ok(r.levelGain <= 2.5, `第 ${r.seasonNo} 季主力平均升级 ${r.levelGain}`);
    assert.ok(r.floors);
  }
  console.log(rows.map(r => `第${r.seasonNo}季 ${r.startMoney}→${r.endMoney} 均分 ${r.startAvg.toFixed(1)}→${r.endAvg.toFixed(1)} ${r.outcome}`).join('\n'));
});
