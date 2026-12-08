// 转会市场（规格 career-v1.md D 节）：身价、窗口、买入、立即出售、AI 报价、电脑球队保底。
// 纯逻辑，遵守 src/sim 的确定性禁令（身价用整数循环乘除，不用幂函数）。
import { clubById, clubs } from '../data/index';
import { random } from './model';
import { rngOf } from './season';
import { ageFactor } from './aging';
import { addMoney, aiLineupOf, baseCard, cardIn, careerSeed, MAX_SQUAD, MIN_SQUAD, moveCard, ownerOf, squadIds, squadOf } from './career';
import type { Career, Offer } from './career';
import { autoCareerLineup } from './manage';
import type { Pos, PlayerCard } from './roster';

// ———————————————————————— 身价（D1） ————————————————————————

/** 身价（万欧元）= 60 × 1.2^(总评 − 60)，取整到 10 万，最低 20 万。 */
export function valueOf(overall: number): number {
  let v = 60;
  for (let o = 60; o < overall; o++) v *= 1.2;
  for (let o = 60; o > overall; o--) v /= 1.2;
  return Math.max(20, Math.floor(v / 10 + 0.5) * 10);
}
/** 一名球员在经营档里的身价：卡面总评（含年龄变化）+ (等级 − 1)，再乘年龄系数（age-v1.md C）。 */
export function playerValue(c: Career, id: string): number {
  const st = c.players[id];
  const card = cardIn(c, id);
  return Math.max(20, round10(valueOf(card.overall + (st ? st.level - 1 : 0)) * ageFactor(card.age ?? 25) / 100));
}
const round10 = (v: number) => Math.floor(v / 10 + 0.5) * 10;

// ———————————————————————— 窗口（D2） ————————————————————————

export type Window = 'summer' | 'winter';
export const windowName: Record<Window, string> = { summer: '夏窗', winter: '冬窗' };
export function windowOf(c: Career): Window | null {
  const s = c.season;
  if (!s.fixtures.some(f => f.result)) return 'summer';
  if (s.league && !s.fixtures.some(f => f.round >= 9 && f.result)) return 'winter';
  return null;
}
export function nextWindowText(c: Career): string {
  const w = windowOf(c);
  if (w) return `${windowName[w]}开放中`;
  return c.season.league ? '下次窗口：下季开始前' : '下次窗口：联赛阶段结束后';
}

// ———————————————————————— 保底（A 节） ————————————————————————

export const aiFloor: Record<Pos, number> = { GK: 2, DF: 5, MF: 5, FW: 3 };
export const AI_MIN_SQUAD = 20;
/** 电脑球队失去这名球员后是否仍满足保底。 */
export function aiCanLose(c: Career, club: string, id: string): boolean {
  const rest = squadOf(c, club).filter(p => p.id !== id);
  if (rest.length < AI_MIN_SQUAD) return false;
  const pos = baseCard(id)!.pos;
  return rest.filter(p => p.pos === pos).length >= aiFloor[pos];
}
export function aiFloorsOk(c: Career): boolean {
  return clubs.every(x => {
    if (x.id === c.club) return true;
    const sq = squadOf(c, x.id);
    return sq.length >= AI_MIN_SQUAD && (Object.keys(aiFloor) as Pos[]).every(pos => sq.filter(p => p.pos === pos).length >= aiFloor[pos]);
  });
}

// ———————————————————————— 买入（D3） ————————————————————————

export const isAiStarter = (c: Career, id: string) => aiLineupOf(c, ownerOf(c, id)).starters.includes(id);
export function askPrice(c: Career, id: string): number {
  return round10(playerValue(c, id) * (isAiStarter(c, id) ? 1.3 : 1));
}
/** 玩家首发均分（含等级）：用来判断球员肯不肯来（D3）。 */
export function teamLevel(c: Career): number {
  return c.lineup.starters.reduce((a, id) => a + cardIn(c, id).overall + (c.players[id]?.level ?? 1) - 1, 0) / 11;
}
export const ATTRACT_GAP = 8;
export function buyProblem(c: Career, id: string): string | null {
  if (!baseCard(id)) return '没有这名球员';
  const from = ownerOf(c, id);
  if (from === c.club) return '已经是你的球员';
  if (!windowOf(c)) return '转会窗口未开';
  if (squadIds(c, c.club).length >= MAX_SQUAD) return `名单已满 ${MAX_SQUAD} 人`;
  if (c.money < askPrice(c, id)) return '经费不足';
  if (!aiCanLose(c, from, id)) return `${clubById(from)!.short}不肯放人（人数不够）`;
  if (cardIn(c, id).overall > teamLevel(c) + ATTRACT_GAP) return '球员看不上你的球队（总评比你的首发均分高 8 以上）';
  return null;
}
export function buy(c: Career, id: string): number {
  const problem = buyProblem(c, id);
  if (problem) throw new RangeError(problem);
  const price = askPrice(c, id), from = ownerOf(c, id);
  addMoney(c, -price, 'transfer', `买入 ${baseCard(id)!.name}（${clubById(from)!.short}）`);
  moveCard(c, id, c.club);
  return price;
}

// ———————————————————————— 卖出（D4） ————————————————————————

export function sellProblem(c: Career, id: string, needWindow = true): string | null {
  if (ownerOf(c, id) !== c.club) return '不是你的球员';
  if (needWindow && !windowOf(c)) return '转会窗口未开';
  const squad = squadOf(c, c.club);
  if (squad.length <= MIN_SQUAD) return `名单至少 ${MIN_SQUAD} 人`;
  if (baseCard(id)!.pos === 'GK' && squad.filter(p => p.pos === 'GK').length <= 2) return '门将至少 2 人';
  if (baseCard(id)!.pos !== 'GK' && squad.filter(p => p.pos !== 'GK').length <= 16) return '场上球员至少 16 人';
  return null;
}
export const quickSellPrice = (c: Career, id: string) => round10(playerValue(c, id) * 0.75);
/** 立即出售的买方：名单 < 30 的电脑球队里实力基准与球员总评最接近的（同样接近取档位高的）。 */
export function quickBuyer(c: Career, id: string): string {
  const o = cardIn(c, id).overall + (c.players[id]?.level ?? 1) - 1;
  const list = clubs.filter(x => x.id !== c.club && squadIds(c, x.id).length < MAX_SQUAD)
    .sort((a, b) => Math.abs(a.base - o) - Math.abs(b.base - o) || a.tier - b.tier);
  return list[0].id;
}
function release(c: Career, id: string, to: string, amount: number, note: string) {
  const name = baseCard(id)!.name;
  addMoney(c, amount, 'transfer', `${note} ${name}（${clubById(to)!.short}）`);
  moveCard(c, id, to);
  c.pending.offers = c.pending.offers.filter(o => o.player !== id);
  if ([...c.lineup.starters, ...c.lineup.bench].includes(id)) c.lineup = autoCareerLineup(c);
}
export function sellNow(c: Career, id: string): { amount: number; club: string } {
  const problem = sellProblem(c, id);
  if (problem) throw new RangeError(problem);
  const amount = quickSellPrice(c, id), club = quickBuyer(c, id);
  release(c, id, club, amount, '卖出');
  return { amount, club };
}

// ———————————————————————— AI 报价（D4） ————————————————————————

/** 窗口打开时生成报价（每个窗口一次）。 */
export function generateOffers(c: Career): Offer[] {
  const w = windowOf(c);
  if (!w) return [];
  const key = `offers-${w}`;
  if (c.done.includes(key)) return [];
  c.done.push(key);
  const rng = rngOf(careerSeed(c, key));
  if (random(rng) < 0.25) return [];
  const count = 1 + Math.floor(random(rng) * 3);
  const pool = squadOf(c, c.club).slice();
  const offers: Offer[] = [];
  for (let i = 0; i < count && pool.length; i++) {
    const weights = pool.map(p => { const x = Math.max(1, p.overall + p.level - 1 - 55); return x * x; });
    let r = random(rng) * weights.reduce((a, b) => a + b, 0);
    let k = 0;
    while (k < pool.length - 1 && r >= weights[k]) { r -= weights[k]; k++; }
    const p: PlayerCard = pool.splice(k, 1)[0];
    const value = playerValue(c, p.id);
    const amount = round10(value * (0.9 + 0.05 * Math.floor(random(rng) * 11)));
    const o = p.overall + p.level - 1;
    let buyers = clubs.filter(x => x.id !== c.club && x.base >= o - 4);
    if (!buyers.length) buyers = [...clubs].filter(x => x.id !== c.club).sort((a, b) => b.base - a.base).slice(0, 1);
    const club = buyers[Math.floor(random(rng) * buyers.length)].id;
    offers.push({ id: `${key}-${i}`, player: p.id, club, amount });
  }
  c.pending.offers.push(...offers);
  return offers;
}
/** 窗口状态同步：关闭时报价失效，打开时生成报价。 */
export function syncMarket(c: Career) {
  if (!windowOf(c)) c.pending.offers = [];
  else generateOffers(c);
}
export function acceptOffer(c: Career, offerId: string) {
  const o = c.pending.offers.find(x => x.id === offerId);
  if (!o) throw new RangeError('报价已失效');
  const problem = sellProblem(c, o.player);
  if (problem) throw new RangeError(problem);
  release(c, o.player, o.club, o.amount, '接受报价卖出');
}
/** 拒绝报价：≥ 1.2 倍身价时该球员状态 −1。返回是否掉状态。 */
export function rejectOffer(c: Career, offerId: string): boolean {
  const o = c.pending.offers.find(x => x.id === offerId);
  if (!o) throw new RangeError('报价已失效');
  c.pending.offers = c.pending.offers.filter(x => x.id !== offerId);
  if (o.amount >= playerValue(c, o.player) * 1.2) {
    const st = c.players[o.player];
    if (st) { st.form = Math.max(-2, st.form - 1); return true; }
  }
  return false;
}

// ———————————————————————— 市场列表（K 节） ————————————————————————

export interface MarketEntry { card: PlayerCard; club: string; price: number; starter: boolean; value: number }
export function marketList(c: Career): MarketEntry[] {
  const out: MarketEntry[] = [];
  for (const x of clubs) {
    if (x.id === c.club) continue;
    const starters = new Set(aiLineupOf(c, x.id).starters);
    for (const id of squadIds(c, x.id)) {
      const card = cardIn(c, id);
      const value = playerValue(c, id);
      out.push({ card, club: x.id, value, starter: starters.has(id), price: round10(value * (starters.has(id) ? 1.3 : 1)) });
    }
  }
  return out;
}
