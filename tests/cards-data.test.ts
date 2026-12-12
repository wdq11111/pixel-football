// 规格 command-cards-v1.md D 节：卡牌数据校验。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { cardById, cards, presetDecks, validateDeck } from '../src/sim/cards';
import { tacticEffects, attributes } from '../src/sim/types';

test('24 张卡：字段完整、id 唯一、费用 2–5、插图存在、效果键合法', () => {
  assert.equal(cards.length, 24);
  assert.equal(new Set(cards.map(c => c.id)).size, 24);
  const keys = new Set<string>([...attributes, ...tacticEffects]);
  cards.forEach((c, i) => {
    assert.ok(c.cost >= 2 && c.cost <= 5 && Number.isInteger(c.cost), c.id);
    assert.ok(c.durationTicks > 0 && Number.isInteger(c.durationTicks), c.id);
    assert.ok(c.name && c.description, c.id);
    assert.equal(c.art, `${21 + i}-${c.name}.png`, '按插图编号顺序排列');
    assert.ok(existsSync(new URL('../assets/pixel/05-战术卡插图/' + c.art, import.meta.url)), c.art);
    for (const k of Object.keys(c.effects)) assert.ok(keys.has(k), `${c.id}.${k}`);
    if (c.kind === 'oneshot') assert.ok(c.trigger?.length, c.id);
    if (c.kind === 'formation') assert.ok(c.formation, c.id);
    if (c.kind === 'sustained' && c.target === 'none') assert.ok(Object.keys(c.effects).length, c.id);
  });
  assert.equal(cards.filter(c => c.target === 'opponent').map(c => c.id).join(), 'tight_mark');
  assert.deepEqual(cards.filter(c => c.group === 'block').map(c => c.name), ['高位逼抢', '低位防守', '全员压上']);
  assert.deepEqual(cards.filter(c => c.group === 'tempo').map(c => c.name), ['控球渗透', '长传冲吊', '冷静控场']);
  assert.deepEqual(cards.filter(c => c.group === 'width').map(c => c.name), ['边路突破', '中路密集']);
});

test('卡组校验与预设卡组', () => {
  for (const deck of Object.values(presetDecks)) validateDeck(deck);
  const ok = presetDecks.player;
  assert.throws(() => validateDeck(ok.slice(0, 7)), RangeError);
  assert.throws(() => validateDeck([...ok.slice(0, 7), ok[0]]), RangeError);
  assert.throws(() => validateDeck([...ok.slice(0, 7), 'nope']), RangeError);
  assert.ok(cardById.high_press);
});
