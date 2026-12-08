// 事件卡（规格 career-v1.md G 节）：16 张事件、触发、二选一、效果。
// 纯逻辑，遵守 src/sim 的确定性禁令。
import { clubById } from '../data/index';
import { random } from './model';
import { rngOf } from './season';
import { addMoney, baseCard, cardIn, careerSeed, squadIds } from './career';
import type { Career, PendingEvent } from './career';
import { levelUp, unavailable } from './manage';
import { playerValue } from './market';

export interface EventOption { label: string; text: string; cost: number }
export interface EventCard {
  id: number; name: string; art: string;
  /** 对象类型：决定 target 怎么选。 */
  target?: 'starter' | 'core' | 'random' | 'lowest' | 'veteran';
  text: string;
  /** 直接型没有 options。 */
  options?: [EventOption, EventOption];
}

const round10 = (v: number) => Math.floor(v / 10 + 0.5) * 10;
export const sponsorBonus = (tier: number) => (tier === 1 ? 600 : tier === 2 ? 450 : 300);
export const agentCost = (c: Career, id: string) => Math.max(100, round10(playerValue(c, id) * 0.05));

/** 16 张事件（G 节表格）。cost 是选项要花的钱（经纪人施压 A 按对象身价另算）。 */
export const events: readonly EventCard[] = [
  { id: 45, name: '更衣室矛盾', art: '45-更衣室矛盾.png', target: 'starter', text: '{p} 和队友起了冲突，更衣室气氛紧张。',
    options: [{ label: '严肃处理', text: '{p} 状态 −2', cost: 0 }, { label: '开会调解', text: '经费 −200 万', cost: 200 }] },
  { id: 46, name: '核心状态火热', art: '46-核心状态火热.png', target: 'core', text: '{p} 训练里脚感火热。状态 +2。' },
  { id: 47, name: '训练伤病', art: '47-训练伤病.png', target: 'random', text: '{p} 在训练中受伤。',
    options: [{ label: '正常休养', text: '缺席 2 场', cost: 0 }, { label: '加急治疗', text: '经费 −150 万，缺席 1 场', cost: 150 }] },
  { id: 48, name: '赞助商追加预算', art: '48-赞助商追加预算.png', text: '赞助商对球队表现满意，追加预算 {money}。' },
  { id: 49, name: '球迷远征助威', art: '49-球迷远征助威.png', text: '大批球迷随队助威，全队体能 +10。' },
  { id: 50, name: '媒体风波', art: '50-媒体风波.png', target: 'core', text: '媒体炒作 {p} 的场外新闻。',
    options: [{ label: '公开回应', text: '经费 −100 万', cost: 100 }, { label: '不予理睬', text: '{p} 状态 −1', cost: 0 }] },
  { id: 51, name: '暴雨天气', art: '51-暴雨天气.png', text: '连日暴雨，训练受限，全队体能 −8。' },
  { id: 52, name: '主场爆满', art: '52-主场爆满.png', text: '球票一售而空，门票收入 +300 万。' },
  { id: 53, name: '青训小将崭露头角', art: '53-青训小将崭露头角.png', target: 'lowest', text: '{p} 在训练中表现抢眼。等级 +2，状态 +1。' },
  { id: 54, name: '老将低迷', art: '54-老将低迷.png', target: 'veteran', text: '{p} 最近找不到状态。状态 −1。' },
  { id: 55, name: '经纪人施压', art: '55-经纪人施压.png', target: 'core', text: '{p} 的经纪人要求加薪。',
    options: [{ label: '加薪安抚', text: '经费 −{cost}，{p} 状态 +1', cost: 0 }, { label: '拒绝', text: '{p} 状态 −2', cost: 0 }] },
  { id: 56, name: '加练特训', art: '56-加练特训.png', text: '教练组提议加练。',
    options: [{ label: '加练', text: '全队经验 +3，体能 −15', cost: 0 }, { label: '照常训练', text: '无事', cost: 0 }] },
  { id: 57, name: '旅途疲劳', art: '57-旅途疲劳.png', text: '长途客场旅行，全队体能 −10。' },
  { id: 58, name: '战术泄露', art: '58-战术泄露.png', text: '你的战术安排被对手打听到了。',
    options: [{ label: '封锁消息', text: '经费 −150 万', cost: 150 }, { label: '置之不理', text: '下一场对手教练升一档', cost: 0 }] },
  { id: 59, name: '队长发言', art: '59-队长发言.png', text: '队长在更衣室讲话鼓舞士气，状态低迷的球员状态回到 0。' },
  { id: 60, name: '医疗团队升级', art: '60-医疗团队升级.png', text: '队医提议升级医疗设备。',
    options: [{ label: '投资', text: '经费 −300 万：所有伤病 −2 场，全队体能 +20', cost: 300 }, { label: '暂不投资', text: '无事', cost: 0 }] },
];
export const eventById = (id: number) => events.find(e => e.id === id)!;
export const EVENT_CHANCE = 0.5;

type Rng = { rng: number };
/** 自有球员里总评 + 等级最高的（同分取号码小的）。 */
export function coreOf(c: Career): string {
  const ids = squadIds(c, c.club);
  const score = (id: string) => cardIn(c, id).overall + c.players[id].level - 1;
  return [...ids].sort((a, b) => score(b) - score(a) || cardIn(c, a).number - cardIn(c, b).number)[0];
}
function pickTarget(c: Career, e: EventCard, rng: Rng): string | undefined {
  const ids = squadIds(c, c.club);
  const fit = ids.filter(id => !unavailable(c.players[id]));
  const pick = (list: string[]) => (list.length ? list[Math.floor(random(rng) * list.length)] : undefined);
  switch (e.target) {
    case 'core': return coreOf(c);
    case 'starter': return pick(c.lineup.starters.filter(id => fit.includes(id))) ?? pick(fit);
    case 'random': return pick(fit);
    case 'lowest': return [...ids].filter(id => baseCard(id)!.pos !== 'GK')
      .sort((a, b) => cardIn(c, a).overall - cardIn(c, b).overall || cardIn(c, a).number - cardIn(c, b).number)[0];
    case 'veteran': return pick(ids.filter(id => cardIn(c, id).overall >= 80));
    default: return undefined;
  }
}

/** 掷一次事件（key 每个间隔一个，只掷一次）。触发时存进待处理并返回。 */
export function rollEvent(c: Career, key: string): PendingEvent | null {
  if (c.done.includes(key)) return null;
  c.done.push(key);
  const rng = rngOf(careerSeed(c, key));
  if (random(rng) >= EVENT_CHANCE) return null;
  const pool = events.filter(e => !c.recentEvents.includes(e.id));
  const e = pool[Math.floor(random(rng) * pool.length)];
  const target = pickTarget(c, e, rng);
  const ev: PendingEvent = { id: e.id, ...(target ? { target } : {}) };
  c.pending.event = ev;
  c.recentEvents.push(e.id);
  if (c.recentEvents.length > 3) c.recentEvents.shift();
  return ev;
}

const fill = (c: Career, text: string, ev: PendingEvent) => text
  .replace(/\{p\}/g, ev.target ? cardIn(c, ev.target).short : '某球员')
  .replace(/\{money\}/g, `${sponsorBonus(clubById(c.club)!.tier)} 万`)
  .replace(/\{cost\}/g, ev.target ? `${agentCost(c, ev.target)} 万` : '');
/** 弹窗内容：标题、说明、选项（含是否可选）。 */
export function eventView(c: Career, ev: PendingEvent = c.pending.event!) {
  const e = eventById(ev.id);
  const options = e.options?.map((o, i) => {
    const cost = optionCost(c, ev, i as 0 | 1);
    return { label: o.label, text: fill(c, o.text, ev), cost, enabled: c.money >= cost };
  });
  return { id: e.id, name: e.name, art: e.art, text: fill(c, e.text, ev), options };
}
export function optionCost(c: Career, ev: PendingEvent, choice: 0 | 1): number {
  const e = eventById(ev.id);
  if (!e.options) return 0;
  if (e.id === 55 && choice === 0) return ev.target ? agentCost(c, ev.target) : 0;
  return e.options[choice].cost;
}

const clampForm = (v: number) => Math.max(-2, Math.min(2, v));
const allStates = (c: Career) => squadIds(c, c.club).map(id => c.players[id]);
const fitness = (c: Career, d: number) => { for (const st of allStates(c)) st.fitness = Math.max(0, Math.min(100, st.fitness + d)); };

/** 处理待处理事件（choice：二选一时 0 或 1）。钱不够的选项被拒绝。返回结果说明。 */
export function resolveEvent(c: Career, choice: 0 | 1 = 0): string {
  const ev = c.pending.event;
  if (!ev) throw new RangeError('没有待处理的事件');
  const e = eventById(ev.id);
  const cost = optionCost(c, ev, choice);
  if (c.money < cost) throw new RangeError('经费不足');
  const st = ev.target ? c.players[ev.target] : undefined;
  const name = ev.target ? cardIn(c, ev.target).short : '';
  const pay = (amount: number) => addMoney(c, -amount, 'event', `${e.name}：${e.options![choice].label}`);
  let out = '';
  switch (e.id) {
    case 45: if (choice === 0) { if (st) st.form = clampForm(st.form - 2); out = `${name} 状态 −2`; } else { pay(200); out = '经费 −200 万'; } break;
    case 46: if (st) st.form = clampForm(st.form + 2); out = `${name} 状态 +2`; break;
    case 47: if (st) { if (choice === 0) st.injury = Math.max(st.injury, 2); else { pay(150); st.injury = Math.max(st.injury, 1); } }
      out = `${name} 缺席 ${st?.injury ?? 0} 场`; break;
    case 48: { const m = sponsorBonus(clubById(c.club)!.tier); addMoney(c, m, 'event', e.name); out = `经费 +${m} 万`; break; }
    case 49: fitness(c, 10); out = '全队体能 +10'; break;
    case 50: if (choice === 0) { pay(100); out = '经费 −100 万'; } else { if (st) st.form = clampForm(st.form - 1); out = `${name} 状态 −1`; } break;
    case 51: fitness(c, -8); out = '全队体能 −8'; break;
    case 52: addMoney(c, 300, 'event', e.name); out = '经费 +300 万'; break;
    case 53: if (st) { st.level = Math.min(5, st.level + 2); st.form = clampForm(st.form + 1); } out = `${name} 等级 +2、状态 +1`; break;
    case 54: if (st) { st.form = clampForm(st.form - 1); out = `${name} 状态 −1`; } else out = '无事'; break;
    case 55: if (choice === 0) { pay(cost); if (st) st.form = clampForm(st.form + 1); out = `经费 −${cost} 万，${name} 状态 +1`; }
      else { if (st) st.form = clampForm(st.form - 2); out = `${name} 状态 −2`; } break;
    case 56: if (choice === 0) {
      for (const id of squadIds(c, c.club)) { c.players[id].xp += 3; levelUp(c, id); }
      fitness(c, -15); out = '全队经验 +3、体能 −15';
    } else out = '无事'; break;
    case 57: fitness(c, -10); out = '全队体能 −10'; break;
    case 58: if (choice === 0) { pay(150); out = '经费 −150 万'; } else { c.leak = true; out = '下一场对手教练升一档'; } break;
    case 59: for (const s of allStates(c)) if (s.form < 0) s.form = 0; out = '状态低迷的球员状态回到 0'; break;
    case 60: if (choice === 0) {
      pay(300);
      for (const s of allStates(c)) s.injury = Math.max(0, s.injury - 2);
      fitness(c, 20); out = '所有伤病 −2 场、全队体能 +20';
    } else out = '无事'; break;
  }
  delete c.pending.event;
  return out;
}
/** 自动处理（测试与自动经理用）：二选一选不花钱的那个；都不花钱选第一个。 */
export function autoResolve(c: Career): string {
  const ev = c.pending.event!;
  const e = eventById(ev.id);
  if (!e.options) return resolveEvent(c, 0);
  const free = ([0, 1] as const).find(i => optionCost(c, ev, i) === 0) ?? 0;
  return resolveEvent(c, free);
}
