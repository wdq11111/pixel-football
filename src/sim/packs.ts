// 卡包与赢球三选一（规格 career-v1.md E、F、H 节）。
// 纯逻辑，遵守 src/sim 的确定性禁令。
import { clubById } from '../data/index';
import { cards } from './cards';
import { random } from './model';
import { rngOf } from './season';
import { addMoney, allCards, baseCard, careerSeed, MAX_SQUAD, moveCard, ownerOf, squadIds } from './career';
import type { Career, Prize } from './career';
import { aiFloor, AI_MIN_SQUAD, playerValue, quickSellPrice } from './market';
import type { Rarity } from './roster';

type Rng = { rng: number };
export const rarities: readonly Rarity[] = ['bronze', 'silver', 'gold', 'legend'];
export type PackKind = 'standard' | 'premium';
export interface PackSpec { name: string; price: number; cards: number; player: number; rarity: readonly number[]; guarantee: boolean; art: string }
/** E 节表格（百分比）。 */
export const packs: Record<PackKind, PackSpec> = {
  standard: { name: '标准卡包', price: 600, cards: 2, player: 60, rarity: [50, 42, 7.5, 0.5], guarantee: false, art: '63-标准卡包.png' },
  premium: { name: '高级卡包', price: 3500, cards: 3, player: 80, rarity: [0, 65, 32, 3], guarantee: true, art: '64-高级卡包.png' },
};
export const TACTIC_VALUE = 100;
export const SKIP_REWARD = 100;
/** F 节表格：对手档位 → 铜/银/金/传奇。 */
export const rewardRarity: Record<1 | 2 | 3 | 4, readonly number[]> = {
  4: [35, 50, 14, 1], 3: [20, 50, 27, 3], 2: [10, 45, 40, 5], 1: [0, 35, 55, 10],
};
export const REWARD_PLAYER = 75;

function pickWeighted(rng: Rng, weights: readonly number[]): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = random(rng) * total;
  for (let i = 0; i < weights.length; i++) { if (r < weights[i]) return i; r -= weights[i]; }
  return weights.length - 1;
}
export const unownedTactics = (c: Career) => cards.map(x => x.id).filter(id => !c.tactics.includes(id));

type Counts = Map<string, Record<string, number>>;
/** 各电脑球队人数与各位置人数（一次算好，抽卡时增量判断保底）。 */
function countsOf(c: Career): Counts {
  const m: Counts = new Map();
  for (const p of allCards()) {
    const club = ownerOf(c, p.id);
    if (club === c.club) continue;
    const x = m.get(club) ?? { total: 0, GK: 0, DF: 0, MF: 0, FW: 0 };
    x.total++; x[p.pos]++;
    m.set(club, x);
  }
  return m;
}
function canTake(c: Career, counts: Counts, id: string, taken: readonly string[]): boolean {
  const club = ownerOf(c, id);
  const x = clubById(club) ? counts.get(club) : undefined; // 退役/别的经营档的青训不算
  if (!x) return false;
  const gone = [...taken.filter(t => baseCard(t) && ownerOf(c, t) === club), id].map(t => baseCard(t)!.pos);
  const pos = baseCard(id)!.pos;
  return x.total - gone.length >= AI_MIN_SQUAD && x[pos] - gone.filter(q => q === pos).length >= aiFloor[pos];
}
const byRarity = new Map<Rarity, string[]>();
for (const p of allCards()) { const l = byRarity.get(p.rarity) ?? []; l.push(p.id); byRarity.set(p.rarity, l); }

/** 抽一名某稀有度的电脑球队球员（E 节）：没人可抽就降一档（铜卡还没有就升档）。 */
function drawPlayer(c: Career, rarity: Rarity, rng: Rng, taken: readonly string[], counts = countsOf(c)): string | null {
  const start = rarities.indexOf(rarity);
  const order = [...rarities.slice(0, start + 1).reverse(), ...rarities.slice(start + 1)];
  for (const r of order) {
    const ok = (byRarity.get(r) ?? []).filter(id => !taken.includes(id) && canTake(c, counts, id, taken));
    if (ok.length) return ok[Math.floor(random(rng) * ok.length)];
  }
  return null;
}
function drawTactic(c: Career, rng: Rng, taken: readonly string[]): string | null {
  const pool = unownedTactics(c).filter(id => !taken.includes(id));
  return pool.length ? pool[Math.floor(random(rng) * pool.length)] : null;
}

export type Slot = { type: 'player'; rarity: number } | { type: 'tactic' };
/** 一包每张的类型与稀有度（E 节表格）；raw = 保底前，slots = 保底后。 */
export function packSlots(kind: PackKind, rng: Rng, tacticsLeft: number): { raw: Slot[]; slots: Slot[] } {
  const spec = packs[kind];
  const raw: Slot[] = [];
  let tactics = 0;
  for (let i = 0; i < spec.cards; i++) {
    const isPlayer = random(rng) * 100 < spec.player || tactics >= tacticsLeft;
    if (isPlayer) raw.push({ type: 'player', rarity: pickWeighted(rng, spec.rarity) });
    else { raw.push({ type: 'tactic' }); tactics++; }
  }
  const slots = raw.slice();
  if (spec.guarantee && !slots.some(s => s.type === 'player' && s.rarity >= 2)) {
    const r = 2 + pickWeighted(rng, spec.rarity.slice(2));
    const last = slots.map(s => s.type).lastIndexOf('player');
    slots[last >= 0 ? last : slots.length - 1] = { type: 'player', rarity: r };
  }
  return { raw, slots };
}

/** 抽一包的内容（不改经营档；同种子同世界永远同结果）。 */
export function rollPack(c: Career, kind: PackKind, seed: number): Prize[] {
  const rng = rngOf(seed);
  const { slots } = packSlots(kind, rng, unownedTactics(c).length);
  const out: Prize[] = [], taken: string[] = [];
  const counts = countsOf(c);
  for (const s of slots) {
    if (s.type === 'tactic') {
      const id = drawTactic(c, rng, taken);
      if (id) { out.push({ type: 'tactic', id }); taken.push(id); continue; }
    }
    const id = drawPlayer(c, rarities[s.type === 'player' ? s.rarity : 1], rng, taken, counts);
    if (id) { out.push({ type: 'player', id }); taken.push(id); }
  }
  return out;
}

export interface Gained { prize: Prize; converted?: number }
/** 把一张卡给玩家：球员归属转移（名单满或已不可签则按身价 50% 折现），战术卡进收藏。 */
export function grant(c: Career, prize: Prize, source: string): Gained {
  if (prize.type === 'tactic') {
    if (!c.tactics.includes(prize.id)) { c.tactics.push(prize.id); return { prize }; }
    addMoney(c, TACTIC_VALUE, 'convert', `${source}：重复战术卡折现`);
    return { prize, converted: TACTIC_VALUE };
  }
  const from = ownerOf(c, prize.id);
  const can = from !== c.club && squadIds(c, c.club).length < MAX_SQUAD && canTake(c, countsOf(c), prize.id, []);
  if (!can) {
    const amount = Math.max(10, Math.floor(playerValue(c, prize.id) * 0.5 / 10 + 0.5) * 10);
    addMoney(c, amount, 'convert', `${source}：${baseCard(prize.id)!.name} 折现`);
    return { prize, converted: amount };
  }
  moveCard(c, prize.id, c.club);
  c.finance.unshift({ kind: 'sign', amount: 0, note: `${source}：签下 ${baseCard(prize.id)!.name}（${clubById(from)!.short}）` });
  return { prize };
}

/** 买一包并打开（E 节）。 */
export function openPack(c: Career, kind: PackKind): Gained[] {
  const spec = packs[kind];
  if (c.money < spec.price) throw new RangeError('经费不足');
  const n = c.counters.packs ?? 0;
  c.counters.packs = n + 1;
  const prizes = rollPack(c, kind, careerSeed(c, `pack-${n}`));
  addMoney(c, -spec.price, 'pack', `购买${spec.name}`);
  return prizes.map(p => grant(c, p, spec.name));
}

/** 一张卡的「立即出售」价值（期望价值统计用）。 */
export const prizeValue = (c: Career, p: Prize) => (p.type === 'tactic' ? TACTIC_VALUE : quickSellPrice(c, p.id));

// ———————————————————————— 三选一（F 节） ————————————————————————

/** 抽三选一的 3 个选项（不改经营档）。knockout = 淘汰赛（对手再升一档）。 */
export function rollReward(c: Career, opponentTier: 1 | 2 | 3 | 4, knockout: boolean, seed: number): Prize[] {
  const tier = (knockout ? Math.max(1, opponentTier - 1) : opponentTier) as 1 | 2 | 3 | 4;
  const rng = rngOf(seed);
  const out: Prize[] = [], taken: string[] = [];
  const counts = countsOf(c);
  for (let guard = 0; out.length < 3 && guard < 30; guard++) {
    const wantTactic = random(rng) * 100 >= REWARD_PLAYER;
    let p: Prize | null = null;
    if (wantTactic) { const id = drawTactic(c, rng, taken); if (id) p = { type: 'tactic', id }; }
    if (!p) { const id = drawPlayer(c, rarities[pickWeighted(rng, rewardRarity[tier])], rng, taken, counts); if (id) p = { type: 'player', id }; }
    if (p) { out.push(p); taken.push(p.id); }
  }
  return out;
}
/** 赢球后生成三选一（每场一次），存进待处理。 */
export function offerReward(c: Career, fixtureId: string, opponent: string, knockout: boolean): Prize[] {
  const key = `reward-${fixtureId}`;
  if (c.done.includes(key)) return [];
  c.done.push(key);
  const list = rollReward(c, clubById(opponent)!.tier, knockout, careerSeed(c, key));
  c.pending.reward = list;
  return list;
}
/** 选一张（index）或折现（index = -1）。 */
export function chooseReward(c: Career, index: number): Gained | null {
  const list = c.pending.reward;
  if (!list) throw new RangeError('没有待领取的奖励');
  if (index >= list.length) throw new RangeError('没有这个选项');
  delete c.pending.reward;
  if (index < 0) { addMoney(c, SKIP_REWARD, 'reward', '三选一折现'); return null; }
  return grant(c, list[index], '赢球奖励');
}
