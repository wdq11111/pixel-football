// 规格 polish-v1.md 验收 4：AI 难度（难度加成 + 教练调校）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presetDecks } from '../src/sim/cards';
import { DIFFICULTY_BOOST, Match, hashMatch, replayMatch } from '../src/sim/match';
import { describeDiff, hardVsEasy, vsProxy } from './helpers/difficulty';

test('难度加成只在电脑队、整场有效、重放一致；教练对教练默认不加', () => {
  const m = new Match({ seed: 9, decks: [[...presetDecks.player], [...presetDecks.hard]], coaches: [null, 'hard'] });
  m.step();
  const s = m.sim.state;
  assert.equal(s.modifiers[0].length, 0);
  const d = s.modifiers[1].find(x => x.id === 'difficulty')!;
  assert.ok(d && d.expires >= s.halfTicks * 2);
  assert.equal(s.bonuses[1].shooting, DIFFICULTY_BOOST.hard);
  assert.equal(s.bonuses[1].stamina, undefined);
  while (m.step()) { /* run */ }
  const again = replayMatch(m.getReplay().options, m.getReplay().commands);
  while (again.step()) { /* run */ }
  assert.equal(hashMatch(again), hashMatch(m));
  const easy = new Match({ seed: 9, decks: [[...presetDecks.player], [...presetDecks.easy]], coaches: [null, 'easy'] });
  easy.step();
  assert.equal(easy.sim.state.bonuses[1].passing, DIFFICULTY_BOOST.easy);
  const cc = new Match({ seed: 9, decks: [[...presetDecks.normal], [...presetDecks.hard]], coaches: ['normal', 'hard'] });
  cc.step();
  assert.equal([...cc.sim.state.modifiers[0], ...cc.sim.state.modifiers[1]].filter(x => x.id === 'difficulty').length, 0);
});

test('C3：easy ≤ −12、normal 在 ±10、hard ≥ +12（对玩家替身），hard 对 easy ≥ +25', () => {
  const e = vsProxy('easy', 300), n = vsProxy('normal', 300), h = vsProxy('hard', 300), he = hardVsEasy(300);
  console.log([describeDiff('电脑 easy 对替身', e), describeDiff('电脑 normal 对替身', n),
    describeDiff('电脑 hard 对替身', h), describeDiff('hard 对 easy', he)].join('\n'));
  assert.ok(e.net <= -12, `easy ${e.net}`);
  assert.ok(n.net >= -10 && n.net <= 10, `normal ${n.net}`);
  assert.ok(h.net >= 12, `hard ${h.net}`);
  assert.ok(he.net >= 25, `hard 对 easy ${he.net}`);
});
