// 规格 career-v1.md 验收 4：转会市场。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newCareer, ownerOf, squadIds, squadOf, aiLineupOf, MAX_SQUAD, moveCard } from '../src/sim/career';
import type { Career } from '../src/sim/career';
import {
  acceptOffer, aiCanLose, aiFloorsOk, askPrice, buy, buyProblem, generateOffers, playerValue, quickBuyer,
  quickSellPrice, rejectOffer, sellNow, sellProblem, syncMarket, valueOf, windowOf,
} from '../src/sim/market';
import { careerRound } from '../src/sim/manage';
import { clubById, clubs } from '../src/data/index';
import { validateLineup } from '../src/sim/roster';

test('身价：随总评严格递增；70/75/80/85/90 与规格举例相差 ≤ 5%', () => {
  for (let o = 45; o < 95; o++) assert.ok(valueOf(o + 1) >= valueOf(o), `${o}`);
  for (let o = 60; o < 95; o++) assert.ok(valueOf(o + 1) > valueOf(o), `${o}`);
  const want: [number, number][] = [[70, 370], [75, 920], [80, 2300], [85, 5720], [90, 14200]];
  for (const [o, v] of want) assert.ok(Math.abs(valueOf(o) - v) / v <= 0.05, `${o}: ${valueOf(o)}`);
  assert.ok(valueOf(45) >= 20);
});

test('窗口：只在第 1 场前（夏窗）和联赛阶段结束到第 9 轮之前（冬窗）打开', () => {
  const c = newCareer(11, 'arsenal', 'normal');
  const seen: (string | null)[] = [windowOf(c)];
  for (let r = 1; r <= 10; r++) { careerRound(c); seen.push(windowOf(c)); }
  assert.deepEqual(seen.slice(0, 9), ['summer', null, null, null, null, null, null, null, 'winter']);
  assert.equal(seen[9], null);
});

test('买入：六个前提各有被拒用例；买入后归属、对方阵容、号码与经费正确', () => {
  const c = newCareer(12, 'arsenal', 'normal');
  const target = [...aiLineupOf(c, 'real').starters].sort((x, y) => askPrice(c, x) - askPrice(c, y))[0];
  assert.equal(askPrice(c, target), Math.floor(playerValue(c, target) * 1.3 / 10 + 0.5) * 10, '首发要价 ×1.3');
  const reserve = squadIds(c, 'real').find(id => !aiLineupOf(c, 'real').starters.includes(id) && !aiLineupOf(c, 'real').bench.includes(id))!;
  assert.equal(askPrice(c, reserve), playerValue(c, reserve), '看台要价 ×1.0');
  assert.equal(buyProblem(c, c.lineup.starters[0]), '已经是你的球员');
  const poor: Career = JSON.parse(JSON.stringify(c)); poor.money = 10;
  assert.equal(buyProblem(poor, target), '经费不足');
  // 名单满。
  const full: Career = JSON.parse(JSON.stringify(c));
  let k = 0;
  for (const x of ['lens', 'sabah', 'slovan', 'viking', 'lask', 'aek', 'slavia']) {
    for (const id of squadIds(full, x).slice(-1)) { if (squadIds(full, full.club).length < MAX_SQUAD) { moveCard(full, id, full.club); k++; } }
  }
  assert.equal(squadIds(full, full.club).length, MAX_SQUAD);
  assert.equal(buyProblem(full, target), `名单已满 ${MAX_SQUAD} 人`);
  // 保底：把 AEK 的后卫买到只剩 5 个后就不卖。
  const aek = squadOf(c, 'aek').filter(p => p.pos === 'DF');
  const floorCase: Career = JSON.parse(JSON.stringify(c));
  floorCase.money = 1e6;
  let refused = '';
  for (const p of aek) { const why = buyProblem(floorCase, p.id); if (why) { refused = why; break; } buy(floorCase, p.id); }
  assert.match(refused, /不肯放人/);
  assert.ok(aiFloorsOk(floorCase));
  // 看不上弱队：萨巴赫买皇马首发。
  const weak = newCareer(12, 'sabah', 'normal');
  weak.money = 1e6;
  const realStar = [...aiLineupOf(weak, 'real').starters].sort((x, y) => askPrice(weak, y) - askPrice(weak, x))[0];
  assert.match(buyProblem(weak, realStar) ?? '', /看不上/);
  // 窗口关闭。
  const closed: Career = JSON.parse(JSON.stringify(c));
  careerRound(closed);
  assert.equal(buyProblem(closed, target), '转会窗口未开');
  // 正常买入。
  const money = c.money, price = askPrice(c, target);
  buy(c, target);
  assert.equal(c.money, money - price);
  assert.equal(ownerOf(c, target), 'arsenal');
  assert.ok(!aiLineupOf(c, 'real').starters.includes(target));
  const nums = squadOf(c, 'arsenal').map(p => p.number);
  assert.equal(new Set(nums).size, nums.length);
  assert.equal(c.players[target].fitness, 100);
  assert.equal(c.finance[0].amount, -price);
});

test('立即出售：0.75 倍身价、买方是实力基准最接近的球队；人数/门将下限；阵容自动补位', () => {
  const c = newCareer(13, 'arsenal', 'normal');
  const id = c.lineup.starters[6];
  const price = quickSellPrice(c, id), buyer = quickBuyer(c, id);
  const o = squadOf(c, 'arsenal').find(p => p.id === id)!.overall;
  const best = Math.min(...clubs.filter(x => x.id !== 'arsenal').map(x => Math.abs(x.base - o)));
  assert.equal(Math.abs(clubById(buyer)!.base - o), best);
  const money = c.money;
  sellNow(c, id);
  assert.equal(c.money, money + price);
  assert.equal(ownerOf(c, id), buyer);
  assert.equal(validateLineup(squadOf(c, 'arsenal'), c.lineup), null);
  assert.ok(!c.lineup.starters.includes(id));
  // 门将下限。
  const gks = squadOf(c, 'arsenal').filter(p => p.pos === 'GK');
  sellNow(c, gks[2].id);
  assert.equal(sellProblem(c, gks[1].id), '门将至少 2 人');
  // 人数下限。
  while (squadIds(c, 'arsenal').length > 18) sellNow(c, squadOf(c, 'arsenal').filter(p => p.pos !== 'GK').pop()!.id);
  assert.equal(sellProblem(c, c.lineup.starters[5]), '名单至少 18 人');
});

test('AI 报价：同种子一致；每窗 0–3 个；0.9–1.4 倍；接受后钱与归属正确；拒绝高价掉状态；窗口关闭失效', () => {
  const counts = [0, 0, 0, 0];
  for (let seed = 1; seed <= 400; seed++) {
    const c = newCareer(seed, 'arsenal', 'normal');
    const offers = generateOffers(c);
    assert.ok(offers.length <= 3);
    counts[offers.length]++;
    assert.deepEqual(generateOffers(c), [], '同一窗口只生成一次');
    for (const o of offers) {
      const v = playerValue(c, o.player);
      assert.ok(o.amount >= v * 0.9 - 10 && o.amount <= v * 1.4 + 10, `${o.amount} vs ${v}`);
      assert.equal(ownerOf(c, o.player), 'arsenal');
      assert.notEqual(o.club, 'arsenal');
    }
    assert.equal(new Set(offers.map(o => o.player)).size, offers.length);
  }
  assert.ok(counts[0] > 60 && counts[0] < 140, `无报价 ${counts[0]}/400`);
  const a = newCareer(77, 'arsenal', 'normal'), b = newCareer(77, 'arsenal', 'normal');
  assert.deepEqual(generateOffers(a), generateOffers(b));
  // 找一个有报价的种子测接受/拒绝。
  let seed = 1, c: Career;
  do { c = newCareer(seed++, 'arsenal', 'normal'); generateOffers(c); } while (c.pending.offers.length < 2);
  const [o1, o2] = c.pending.offers;
  const money = c.money;
  acceptOffer(c, o1.id);
  assert.equal(c.money, money + o1.amount);
  assert.equal(ownerOf(c, o1.player), o1.club);
  const st = c.players[o2.player], before = st.form;
  const high = o2.amount >= playerValue(c, o2.player) * 1.2;
  assert.equal(rejectOffer(c, o2.id), high);
  assert.equal(st.form, high ? Math.max(-2, before - 1) : before);
  // 窗口关闭失效。
  let d: Career;
  seed = 1;
  do { d = newCareer(seed++, 'arsenal', 'normal'); generateOffers(d); } while (!d.pending.offers.length);
  careerRound(d);
  syncMarket(d);
  assert.deepEqual(d.pending.offers, []);
});

test('保底：连续买走 300 名可买球员后，所有电脑球队仍满足保底', () => {
  const c = newCareer(21, 'arsenal', 'normal');
  c.money = 1e8;
  let bought = 0;
  for (const x of clubs) for (const id of squadIds(c, x.id)) {
    if (x.id === 'arsenal' || bought >= 300) continue;
    if (aiCanLose(c, x.id, id)) {
      // 每买一个就卖掉一个最差的，保持名单不满。
      if (!buyProblem(c, id)) { buy(c, id); bought++; const pos = squadOf(c, 'arsenal').find(p => p.id === id)!.pos; const worst = squadOf(c, 'arsenal').filter(p => p.pos === pos && p.id !== id).sort((p, q) => p.overall - q.overall)[0]; c.pending.offers = []; sellNow(c, worst.id); }
    }
  }
  assert.ok(bought > 100, `买了 ${bought}`);
  assert.ok(aiFloorsOk(c));
});
