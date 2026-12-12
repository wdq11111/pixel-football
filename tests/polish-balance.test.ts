// 规格 polish-v1.md 验收 2、3：数值平衡（攻防分开校准 + 主场优势）与主场优势规则。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOME, fixtureSetups, playerSetups, withHome } from '../src/sim/season';
import { clubSetup } from './helpers/polishengine';
import { polishBalance } from './helpers/polishbalance';

test('验收 3：主场优势只加在主队、体能不加、上限 99；决赛不加；玩家那场与后台同一规则', () => {
  const h = clubSetup('real'), a = clubSetup('sabah');
  const boosted = withHome(h);
  boosted.players.forEach((p, i) => {
    for (const [k, v] of Object.entries(p.attributes)) {
      const base = h.players[i].attributes[k as keyof typeof p.attributes];
      assert.equal(v, k === 'stamina' ? base : Math.min(99, base + HOME.boost), k);
    }
  });
  const [x, y] = fixtureSetups({ round: 3 }, h, a);
  assert.deepEqual(x, boosted);
  assert.deepEqual(y, a);
  assert.deepEqual(fixtureSetups({ round: 17 }, h, a), [h, a]);
  // 玩家（引擎 0 队）客场：主场优势加在对手身上，与后台模拟逐项相等。
  assert.deepEqual(playerSetups({ round: 3 }, false, a, h), [a, boosted]);
  assert.deepEqual(playerSetups({ round: 3 }, true, h, a), [boosted, a]);
});

test('验收 2：B3 平衡目标', () => {
  const { checks, text } = polishBalance();
  console.log(text);
  for (const c of checks) assert.ok(c.pass, `${c.rule}：${c.value}`);
});
