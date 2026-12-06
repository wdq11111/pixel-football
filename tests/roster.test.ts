// 规格 squad-v1.md 验收 3、4、5：球员卡生成、阵容校验与自动选阵、属性换算与位置适配。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formations } from '../src/sim/model';
import {
  ENGINE_SCALES, FIT_PENALTY, autoLineup, cardKeys, effective, engineAttributes, fitOf, lineupScore, makeCard, overallOf,
  rarityOf, rolesOf, teamSetup, validateLineup,
} from '../src/sim/roster';
import type { Lineup, PlayerCard, PlayerRow, Pos } from '../src/sim/roster';

const plan: [Pos, number][] = [['GK', 3], ['DF', 8], ['MF', 7], ['FW', 5]];
export function fixture(club = 'test', base = 78): PlayerCard[] {
  const rows: PlayerRow[] = [];
  let n = 1;
  for (const [pos, count] of plan) for (let i = 0; i < count; i++, n++) {
    rows.push({ number: n, name: `Player ${pos}${i} Testname${n}`, pos, overall: base + 6 - i * 2 - (n % 3) });
  }
  return rows.map(r => makeCard(club, r));
}

test('验收 3：属性 0–99、总评公式回算等于数据总评、生成确定、稀有度分档、等级/状态加成', () => {
  for (let O = 45; O <= 95; O++) for (const pos of ['GK', 'DF', 'MF', 'FW'] as Pos[]) for (const name of ['A B', 'Ćelić Ñoño', 'X']) {
    const row: PlayerRow = { number: 9, name, pos, overall: O };
    const c = makeCard('c', row);
    for (const k of cardKeys) assert.ok(c.attrs[k] >= 0 && c.attrs[k] <= 99, `${pos} ${O} ${k}=${c.attrs[k]}`);
    assert.equal(overallOf(pos, c.attrs), O, `${pos} ${O} ${name}`);
    assert.equal(c.overall, O);
    assert.deepEqual(makeCard('c', row), c);
  }
  assert.deepEqual([64, 65, 74, 75, 84, 85].map(rarityOf), ['bronze', 'silver', 'silver', 'gold', 'gold', 'legend']);
  const c = makeCard('c', { number: 10, name: 'Some One', pos: 'MF', overall: 80 });
  const up = effective({ ...c, level: 2 });
  const hot = effective({ ...c, form: 1 });
  for (const k of ['pac', 'sho', 'pas', 'dri', 'def', 'sta'] as const) {
    assert.equal(up[k], c.attrs[k] + 1);
    assert.equal(hot[k], c.attrs[k] + 2);
  }
});

test('验收 4：validateLineup 8 种错误各有原因，合法阵容通过', () => {
  const squad = fixture();
  const ok = autoLineup(squad, '4-3-3');
  assert.equal(validateLineup(squad, ok), null);
  const gk = squad.filter(c => c.pos === 'GK');
  const fw = squad.find(c => c.pos === 'FW' && !ok.starters.includes(c.id) && !ok.bench.includes(c.id))
    ?? squad.find(c => c.pos === 'FW')!;
  const swap = (l: Lineup, edit: (l: Lineup) => void) => { const c = structuredClone(l); edit(c); return c; };
  const cases: [Lineup, string][] = [
    [swap(ok, l => { (l as { formation: string }).formation = '2-3-5'; }), 'formation'],
    [swap(ok, l => { l.starters.pop(); }), 'starters'],
    [swap(ok, l => { l.bench.push(fw.id); }), 'bench'],
    [swap(ok, l => { l.starters[5] = 'nobody-1'; }), 'unknown'],
    [swap(ok, l => { l.starters[5] = l.starters[6]; }), 'duplicate'],
    [swap(ok, l => { const i = l.starters.indexOf(ok.starters[0]); l.starters[i] = l.starters[3]; l.starters[3] = ok.starters[0]; }), 'keeper'],
    [swap(ok, l => { const b = l.bench.findIndex(id => gk.some(g => g.id === id)); l.starters[4] = l.bench[b]; l.bench[b] = ok.starters[4]; }), 'outfieldKeeper'],
    [swap(ok, l => { const b = l.bench.findIndex(id => gk.some(g => g.id === id)); const rest = squad.find(c => c.pos !== 'GK' && !l.starters.includes(c.id) && !l.bench.includes(c.id))!; l.bench[b] = rest.id; }), 'benchKeeper'],
  ];
  for (const [l, reason] of cases) assert.equal(validateLineup(squad, l), reason);
});

test('验收 4：5 种阵型自动选阵合法，任意首发↔替补/看台交换不会让位置总评之和变大超过 3', () => {
  const squad = fixture();
  for (const f of formations) {
    const l = autoLineup(squad, f);
    assert.equal(validateLineup(squad, l), null, f);
    const score = lineupScore(squad, l);
    const roles = rolesOf(f);
    for (let s = 1; s < 11; s++) for (const c of squad) {
      if (c.pos === 'GK' || l.starters.includes(c.id) || fitOf(roles[s], c.pos) === 'no') continue;
      const t = structuredClone(l); t.starters[s] = c.id;
      assert.ok(lineupScore(squad, t) <= score + 3, `${f} 位置 ${s} 换成 ${c.name}`);
    }
  }
});

// 第 7 步攻防分开校准（polish-v1.md B1）：进攻组 ENGINE_SCALES.attack，防守组 ENGINE_SCALES.defense。
const scaleBy = (k: number) => (v: number) => Math.min(99, Math.max(0, Math.floor(50 + (v - 50) * k + 0.5)));
const scale = scaleBy(ENGINE_SCALES.defense);
const att = scaleBy(ENGINE_SCALES.attack);

test('验收 5：换算与 C1 一致（含校准系数）；勉强/不适合位置有效属性低 4/10（速度、体能除外）', () => {
  const squad = fixture();
  for (const c of squad) {
    const e = engineAttributes(c);
    const a = c.attrs;
    const near = (x: number, y: number, tol = 1) => assert.ok(Math.abs(x - y) <= tol, `${c.name} ${x} vs ${y}`);
    assert.equal(e.pace, att(a.pac)); assert.equal(e.shooting, att(a.sho)); assert.equal(e.passing, att(a.pas));
    assert.equal(e.dribbling, att(a.dri)); assert.equal(e.stamina, scale(a.sta)); assert.equal(e.defending, scale(a.def));
    assert.equal(e.goalkeeping, scale(a.gk));
    near(e.vision, att((2 * a.pas + a.dri) / 3));
    assert.ok(Math.abs(e.acceleration - att(a.pac)) <= 4 && Math.abs(e.tackling - scale(a.def)) <= 3);
    if (c.pos === 'GK') assert.equal(e.positioning, scale(a.gk - 2));
    if (c.pos !== 'GK') {
      const good = c.pos === 'DF' ? 'DF' : c.pos === 'MF' ? 'MF' : 'FW';
      const okRole = c.pos === 'DF' ? 'MF' : c.pos === 'MF' ? 'FW' : 'MF';
      const badRole = c.pos === 'DF' ? 'FW' : c.pos === 'MF' ? null : 'DF';
      assert.equal(fitOf(okRole, c.pos), 'ok');
      const g = effective(c, good);
      const o = effective(c, okRole);
      for (const k of ['sho', 'pas', 'dri', 'def'] as const) assert.equal(g[k] - o[k], FIT_PENALTY.ok, k);
      assert.equal(g.pac, o.pac); assert.equal(g.sta, o.sta);
      const ge = engineAttributes(c, good); const oe = engineAttributes(c, okRole);
      assert.equal(ge.shooting, att(g.sho)); assert.equal(oe.shooting, att(o.sho));
      assert.equal(ge.pace, oe.pace);
      if (badRole) {
        const b = effective(c, badRole);
        for (const k of ['sho', 'pas', 'dri', 'def'] as const) assert.equal(g[k] - b[k], FIT_PENALTY.bad, k);
      }
    }
  }
  const setup = teamSetup(squad, autoLineup(squad, '4-2-3-1'));
  assert.equal(setup.players.length, 18);
  assert.equal(setup.players[0].goalkeeper, true);
});
