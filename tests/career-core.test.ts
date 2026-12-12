// 规格 career-v1.md A、I 节：经营档新建、世界归属与名单、比赛用球队、存档校验、导出导入、旧档升级（验收 3 前半、8）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  aiLineupOf, careerFromSeason, careerTeam, deserializeCareer, exportCareer, importCareer, moveCard, newCareer,
  ownerOf, serializeCareer, squadIds, squadOf, STARTER_TACTICS, tierBudget, PARTICIPATION,
} from '../src/sim/career';
import { clubById, clubs } from '../src/data/index';
import { startSeason, playRound } from '../src/sim/campaign';
import { validateLineup } from '../src/sim/roster';

test('新经营：首季经费按档位、名单 = 数据名单、12 张战术卡、阵容合法', () => {
  for (const id of ['arsenal', 'dortmund', 'napoli', 'sabah']) {
    const c = newCareer(5, id, 'normal');
    const tier = clubById(id)!.tier;
    assert.equal(c.money, tierBudget[tier] + PARTICIPATION);
    assert.deepEqual(squadIds(c, id), clubById(id)!.squad.map(p => p.id));
    assert.equal(c.tactics.length, 12);
    assert.deepEqual(c.tactics, [...STARTER_TACTICS]);
    assert.equal(validateLineup(squadOf(c, id), c.lineup), null);
    assert.equal(Object.keys(c.players).length, 23);
  }
  assert.equal(newCareer(5, 'arsenal', 'normal').money, 13860);
  // 首季抽签与第 5 步同种子一致。
  assert.deepEqual(newCareer(42, 'arsenal', 'normal').season, startSeason(42, 'arsenal', 'normal'));
});

test('转会归属：名单增减、撞号改号、电脑选阵按新名单、玩家状态增删', () => {
  const c = newCareer(1, 'arsenal', 'normal');
  const real = clubById('real')!;
  const star = aiLineupOf(c, 'real').starters[10];
  const card = real.squad.find(p => p.id === star)!;
  moveCard(c, star, 'arsenal');
  assert.equal(ownerOf(c, star), 'arsenal');
  assert.ok(squadIds(c, 'arsenal').includes(star));
  assert.ok(!squadIds(c, 'real').includes(star));
  assert.ok(!aiLineupOf(c, 'real').starters.includes(star) && !aiLineupOf(c, 'real').bench.includes(star));
  assert.ok(c.players[star]);
  const numbers = squadOf(c, 'arsenal').map(p => p.number);
  assert.equal(new Set(numbers).size, numbers.length, '玩家球队号码不重复');
  const arsenalNumbers = clubById('arsenal')!.squad.map(p => p.number);
  if (arsenalNumbers.includes(card.number)) assert.notEqual(c.numbers[star], undefined);
  // 再卖回去：号码恢复、状态删除、归属记录清掉。
  moveCard(c, star, 'real');
  assert.equal(c.owners[star], undefined);
  assert.equal(c.numbers[star], undefined);
  assert.equal(c.players[star], undefined);
});

test('比赛用球队：玩家球队开场体能 = fitness/100（不低于 0.3），等级与状态进属性', () => {
  const c = newCareer(1, 'arsenal', 'normal');
  const first = c.lineup.starters[1];
  c.players[first].fitness = 64;
  c.players[c.lineup.starters[2]].fitness = 10;
  const t = careerTeam(c, 'arsenal');
  assert.equal(t.setup.players[1].energy, 0.64);
  assert.equal(t.setup.players[2].energy, 0.3);
  assert.equal(t.setup.players[3].energy, 1);
  const before = t.setup.players[5].attributes.passing;
  c.players[c.lineup.starters[5]].level = 3;
  c.players[c.lineup.starters[5]].form = 2;
  assert.ok(careerTeam(c, 'arsenal').setup.players[5].attributes.passing > before);
  const ai = careerTeam(c, 'real');
  assert.ok(ai.setup.players.every(p => p.energy === undefined));
});

test('存档：序列化往返相等；坏档返回 null 不抛错', () => {
  const c = newCareer(9, 'psv', 'hard');
  playRound(c.season);
  moveCard(c, clubById('lens')!.squad[5].id, 'psv');
  const text = serializeCareer(c);
  assert.deepEqual(deserializeCareer(text), c);
  const bad = (mut: (x: any) => void) => { const x = JSON.parse(text); mut(x); return deserializeCareer(JSON.stringify(x)); };
  assert.equal(deserializeCareer(null), null);
  assert.equal(deserializeCareer('{oops'), null);
  assert.equal(bad(x => { x.version = 2; }), null);
  assert.equal(bad(x => { x.money = -5; }), null);
  assert.equal(bad(x => { x.owners['nobody-99'] = 'psv'; }), null);
  assert.equal(bad(x => { x.owners[clubById('lens')!.squad[6].id] = 'atlantis'; }), null);
  assert.equal(bad(x => { delete x.players[Object.keys(x.players)[0]]; }), null);
  assert.equal(bad(x => { x.players[Object.keys(x.players)[0]].form = 5; }), null);
  assert.equal(bad(x => { x.deck[0] = 'back_three'; }), null, '卡组里有没拥有的卡');
  assert.equal(bad(x => { x.lineup.starters[0] = x.lineup.starters[1]; }), null);
  assert.equal(bad(x => { x.season.fixtures.pop(); }), null);
  assert.equal(bad(x => { x.season = null; }), null);
});

test('导出 → 导入得到相同经营档；坏文件被拒绝', () => {
  const c = newCareer(3, 'bodo', 'easy');
  const file = exportCareer(c);
  assert.equal(JSON.parse(file).game, 'pixel-football');
  assert.deepEqual(importCareer(file), c);
  assert.equal(importCareer('not json'), null);
  assert.equal(importCareer(JSON.stringify({ game: 'other', kind: 'career', version: 1, career: c })), null);
  assert.equal(importCareer(serializeCareer(c)), null, '没有文件头');
});

test('第 5 步旧档升级：赛季进度不变、首季经费与默认收藏', () => {
  const s = startSeason(17, 'inter', 'normal');
  playRound(s); playRound(s);
  const before = JSON.stringify(s);
  const c = careerFromSeason(JSON.parse(before));
  assert.equal(JSON.stringify(c.season), before);
  assert.equal(c.money, tierBudget[1] + PARTICIPATION);
  assert.equal(c.tactics.length, 12);
  assert.deepEqual(deserializeCareer(serializeCareer(c)), c);
  assert.ok(clubs.length === 36);
});
