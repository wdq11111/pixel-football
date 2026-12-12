// 规格 season-v1.md 验收 3：积分榜与 11 条排名规则。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { standings, tiebreaks } from '../src/sim/season';
import type { Result } from '../src/sim/season';

const R = (h: number, a: number, yellows: [number, number] = [0, 0], reds: [number, number] = [0, 0]): Result =>
  ({ score: [h, a], yellows, reds, scorers: [[], []] });
const g = (home: string, away: string, h: number, a: number, y?: [number, number], r?: [number, number]) =>
  ({ home, away, result: R(h, a, y, r) });
const order = (teams: string[], games: ReturnType<typeof g>[], rank = (id: string) => teams.indexOf(id)) =>
  standings(teams, games, rank).map(r => r.id);

test('胜 3 平 1 负 0，场次与进失球', () => {
  const rows = standings(['A', 'B', 'C'], [g('A', 'B', 2, 0), g('C', 'A', 1, 1), { home: 'B', away: 'C' }], () => 0);
  const a = rows.find(r => r.id === 'A')!;
  assert.deepEqual([a.played, a.won, a.drawn, a.lost, a.gf, a.ga, a.gd, a.pts], [2, 1, 1, 0, 3, 1, 2, 4]);
  const b = rows.find(r => r.id === 'B')!;
  assert.deepEqual([b.played, b.pts], [1, 0]);
  assert.equal(tiebreaks.length, 10); // 第 11 条系数由 rank 决定
});

// 每条规则一个用例：X 和 Y 前面的规则都相同，只有这一条不同，X 应排在 Y 前；其余球队只是陪衬对手。
test('规则 1 积分', () => assert.deepEqual(order(['Y', 'X', 'P', 'Q'], [g('X', 'P', 1, 0), g('Y', 'Q', 0, 0)]).slice(0, 2), ['X', 'Y']));
test('规则 2 净胜球', () => assert.deepEqual(order(['Y', 'X', 'P', 'Q'], [g('X', 'P', 3, 0), g('Y', 'Q', 3, 1)]).slice(0, 2), ['X', 'Y']));
test('规则 3 进球', () => assert.deepEqual(order(['Y', 'X', 'P', 'Q'], [g('X', 'P', 3, 1), g('Y', 'Q', 2, 0)]).slice(0, 2), ['X', 'Y']));
test('规则 4 客场进球', () => {
  // X、Y 都是 2 胜，进 4 失 1；X 客场进 3，Y 客场进 1。
  const games = [g('X', 'P', 1, 0), g('Q', 'X', 1, 3), g('Y', 'R', 3, 1), g('S', 'Y', 0, 1)];
  const rows = standings(['Y', 'X', 'P', 'Q', 'R', 'S'], games, id => ['Y', 'X'].indexOf(id));
  const x = rows.find(r => r.id === 'X')!, y = rows.find(r => r.id === 'Y')!;
  assert.deepEqual([x.pts, x.gd, x.gf], [y.pts, y.gd, y.gf]);
  assert.ok(x.awayGf > y.awayGf);
  assert.ok(rows.findIndex(r => r.id === 'X') < rows.findIndex(r => r.id === 'Y'));
});
test('规则 5 胜场', () => {
  // X：1 胜 0 平 1 负 = 3 分 / 3–3；Y：0 胜 3 平 = 3 分 / 3–3。客场进球都 0。
  const games = [g('X', 'P', 3, 0), g('X', 'Q', 0, 3), g('Y', 'R', 1, 1), g('Y', 'S', 1, 1), g('Y', 'T', 1, 1)];
  const ids = order(['Y', 'X', 'P', 'Q', 'R', 'S', 'T'], games, id => (id === 'Y' ? 0 : 1));
  assert.ok(ids.indexOf('X') < ids.indexOf('Y'));
});
test('规则 6 客场胜场', () => {
  // X、Y 都 1 胜 1 负、进 2 失 2、客场进 1；X 的胜场在客场。
  const games = [g('P', 'X', 0, 1), g('X', 'Q', 1, 2), g('Y', 'R', 1, 0), g('S', 'Y', 2, 1)];
  const rows = standings(['Y', 'X', 'P', 'Q', 'R', 'S'], games, id => (id === 'Y' ? 0 : 1));
  const x = rows.find(r => r.id === 'X')!, y = rows.find(r => r.id === 'Y')!;
  assert.deepEqual([x.pts, x.gd, x.gf, x.awayGf, x.won], [y.pts, y.gd, y.gf, y.awayGf, y.won]);
  assert.ok(x.awayWon > y.awayWon);
  assert.ok(rows.indexOf(x) < rows.indexOf(y));
});
test('规则 7 对手积分', () => {
  // X、Y 都 1–0 主场胜一场；X 的对手 P 另外赢了一场（3 分），Y 的对手 Q 另外输了一场。
  const games = [g('X', 'P', 1, 0), g('Y', 'Q', 1, 0), g('P', 'M', 1, 0), g('N', 'Q', 1, 0)];
  const rows = standings(['Y', 'X', 'P', 'Q', 'M', 'N'], games, id => (id === 'Y' ? 0 : 1));
  const x = rows.find(r => r.id === 'X')!, y = rows.find(r => r.id === 'Y')!;
  assert.ok(x.oppPts > y.oppPts);
  assert.ok(rows.indexOf(x) < rows.indexOf(y));
});
test('规则 8 对手净胜球', () => {
  // 对手积分相同（各 3 分）；P 总计 3–1 净胜 +2，Q 总计 1–1 净胜 0。
  const games = [g('X', 'P', 1, 0), g('Y', 'Q', 1, 0), g('P', 'M', 3, 0), g('Q', 'N', 1, 0)];
  const rows = standings(['Y', 'X', 'P', 'Q', 'M', 'N'], games, id => (id === 'Y' ? 0 : 1));
  const x = rows.find(r => r.id === 'X')!, y = rows.find(r => r.id === 'Y')!;
  assert.equal(x.oppPts, y.oppPts);
  assert.ok(x.oppGd > y.oppGd);
  assert.ok(rows.indexOf(x) < rows.indexOf(y));
});
test('规则 9 对手进球', () => {
  const games = [g('X', 'P', 1, 0), g('Y', 'Q', 1, 0), g('P', 'M', 3, 1), g('Q', 'N', 2, 0)];
  const rows = standings(['Y', 'X', 'P', 'Q', 'M', 'N'], games, id => (id === 'Y' ? 0 : 1));
  const x = rows.find(r => r.id === 'X')!, y = rows.find(r => r.id === 'Y')!;
  assert.deepEqual([x.oppPts, x.oppGd], [y.oppPts, y.oppGd]);
  assert.ok(x.oppGf > y.oppGf);
  assert.ok(rows.indexOf(x) < rows.indexOf(y));
});
test('规则 10 纪律分', () => {
  // X 一黄（1 分），Y 一红（3 分）；对手对称。
  const games = [g('X', 'P', 1, 0, [1, 0]), g('Y', 'Q', 1, 0, [0, 0], [1, 0])];
  const rows = standings(['Y', 'X', 'P', 'Q'], games, id => (id === 'Y' ? 0 : 1));
  const x = rows.find(r => r.id === 'X')!, y = rows.find(r => r.id === 'Y')!;
  assert.deepEqual([x.discipline, y.discipline], [1, 3]);
  assert.ok(rows.indexOf(x) < rows.indexOf(y));
});
test('规则 11 系数', () => {
  const games = [g('X', 'P', 1, 0), g('Y', 'Q', 1, 0)];
  assert.deepEqual(order(['Y', 'X', 'P', 'Q'], games, id => ['X', 'Y', 'P', 'Q'].indexOf(id)).slice(0, 2), ['X', 'Y']);
  assert.deepEqual(order(['Y', 'X', 'P', 'Q'], games, id => ['Y', 'X', 'P', 'Q'].indexOf(id)).slice(0, 2), ['Y', 'X']);
});
