// 规格 squad-v1.md 验收 7：36 队球衣只用调色板颜色，所有对阵经撞色处理后双方可区分。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clubs } from '../src/data/index';
import { PALETTE } from '../src/render/palette';
import { CLASH, colorDistance, kitFor, kits, lookFor, resolveKits, setMatchKits, slotColors } from '../src/render/kits';
import { Slot } from '../src/render/sprites';

test('36 队主客场球衣都存在且只用调色板颜色', () => {
  for (const c of clubs) for (const side of ['home', 'away']) {
    const k = kits[`${c.id}.${side}`];
    assert.ok(k, `${c.name} ${side}`);
    for (const color of [...k.shirt, ...k.shorts, k.socks, k.number]) assert.ok(PALETTE.includes(color.toUpperCase()), `${c.name} ${color}`);
  }
});

test('36 × 35 种对阵：双方上衣中间色距离 ≥ 120，门将与双方场上球员及对方门将都 ≥ 120', () => {
  let switched = 0;
  for (const a of clubs) for (const b of clubs) {
    if (a === b) continue;
    const k = resolveKits(a.id, b.id);
    const m = (key: string) => kits[key].shirt[1];
    assert.equal(k.home, `${a.id}.home`);
    if (k.away !== `${b.id}.home`) switched++;
    assert.ok(colorDistance(m(k.home), m(k.away)) >= CLASH, `${a.id} vs ${b.id}`);
    for (const [gk, other] of [[k.homeKeeper, k.awayKeeper]] as const) {
      for (const key of [k.home, k.away, other]) assert.ok(colorDistance(m(gk), m(key)) >= CLASH, `${a.id} vs ${b.id} 门将`);
    }
    for (const key of [k.home, k.away]) assert.ok(colorDistance(m(k.awayKeeper), m(key)) >= CLASH);
  }
  assert.ok(switched > 0 && switched < 36 * 35);
});

test('setMatchKits 后小人按本场球衣上色', () => {
  const k = resolveKits('arsenal', 'mancity');
  setMatchKits(k);
  try {
    assert.equal(kitFor(0, false), 'arsenal.home');
    assert.equal(kitFor(1, true), k.awayKeeper);
    const shirt = PALETTE[slotColors(lookFor(1, false, 20))[Slot.ShirtM]];
    assert.equal(shirt, kits[k.away].shirt[1].toUpperCase());
  } finally { setMatchKits(null); }
  assert.equal(kitFor(0, false), 'blue');
});
