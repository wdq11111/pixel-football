// 在线对战页（规格 online-v1.md C 节）：选队、建房/加入/手动连接、握手（版本、指纹、阵容、卡组）。
// 握手完成后把连接交给 main.ts 开赛。
import { clubs } from '../data/index';
import type { Club } from '../data/index';
import { validateDeck } from '../sim/cards';
import type { CardId } from '../sim/cards';
import { lineupOverall, teamSetup, validateLineup } from '../sim/roster';
import type { Lineup } from '../sim/roster';
import type { TeamSetup } from '../sim/types';
import { NET_VERSION, engineFingerprint } from '../net/lockstep';
import type { NetMsg } from '../net/lockstep';
import { NetFail, hostRoom, joinRoom, manualGuest, manualHost, normalizeCode } from '../net/peer';
import type { Link } from '../net/peer';
import { showStep } from './squad';

export interface Hello { club: string; lineup: Lineup; team: TeamSetup; deck: CardId[] }
export interface OnlineStart { link: Link; role: 0 | 1; seed: number; hellos: [Hello, Hello]; clubs: [Club, Club] }
export interface OnlineApi {
  lineupOf(club: Club): Lineup;
  editLineup(club: Club, done: () => void): void;
  deck(): CardId[];
  start(game: OnlineStart): void;
  menu(): void;
}

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
const clubById = (id: string) => clubs.find(c => c.id === id);
let fingerprint = '';
const fp = () => (fingerprint ||= engineFingerprint());

export function initOnlineUI(api: OnlineApi) {
  const select = byId<HTMLSelectElement>('online-club');
  const status = byId('online-status');
  const tiers = [1, 2, 3, 4].map(t => {
    const g = document.createElement('optgroup');
    g.label = `第 ${t} 档`;
    for (const c of clubs.filter(x => x.tier === t)) g.append(new Option(c.name, c.id));
    return g;
  });
  select.replaceChildren(...tiers);
  let club: Club = clubById(load('pf-online-club') ?? load('pf-club') ?? '') ?? clubById('arsenal')!;
  let abort: AbortController | null = null;
  let link: Link | null = null;
  let busy = false;

  function load(key: string): string | null {
    try { return JSON.parse(localStorage.getItem(key) ?? 'null') as string | null; } catch { return null; }
  }
  function say(text: string, bad = false) { status.textContent = text; status.classList.toggle('bad', bad); }
  function setBusy(on: boolean) {
    busy = on;
    for (const id of ['online-host', 'online-join', 'online-code', 'online-manual-host', 'online-manual-guest', 'online-club', 'online-lineup', 'online-back']) {
      (byId(id) as HTMLButtonElement).disabled = on;
    }
    byId('online-cancel').hidden = !on;
  }
  function reset() {
    abort?.abort();
    abort = null;
    link?.close();
    link = null;
    setBusy(false);
    byId('online-room').hidden = true;
    byId('online-manual-box').hidden = true;
  }
  function renderTeam() {
    select.value = club.id;
    const l = api.lineupOf(club);
    byId('online-ovr').textContent = `首发均分 ${lineupOverall(club.squad, l).toFixed(1)}`;
  }

  select.onchange = () => {
    club = clubById(select.value) ?? club;
    try { localStorage.setItem('pf-online-club', JSON.stringify(club.id)); } catch { /* 无痕模式 */ }
    renderTeam();
  };
  byId('online-lineup').onclick = () => api.editLineup(club, () => open());
  byId('online-back').onclick = () => { reset(); api.menu(); };
  byId('online-cancel').onclick = () => { reset(); say('已取消'); };

  /** 出错统一处理。 */
  function failed(e: unknown) {
    if (e instanceof NetFail && e.code === 'cancel') return;
    reset();
    say(e instanceof NetFail ? e.message : '连接失败', true);
  }

  byId('online-host').onclick = () => {
    reset(); setBusy(true);
    abort = new AbortController();
    say('正在连接房间服务器…');
    hostRoom(code => {
      byId('online-room-code').textContent = code;
      byId('online-room').hidden = false;
      byId('online-room').scrollIntoView({ block: 'nearest' });
      say('房间已建好，等对方输入房间码…');
    }, abort.signal).then(l => connected(l, 0), failed);
  };
  const join = () => {
    const code = normalizeCode(byId<HTMLInputElement>('online-code').value);
    if (!code) { say('房间码是 6 位字母或数字', true); return; }
    reset(); setBusy(true);
    abort = new AbortController();
    say(`正在加入房间 ${code}…`);
    joinRoom(code, abort.signal).then(l => connected(l, 1), failed);
  };
  byId('online-join').onclick = join;
  byId<HTMLInputElement>('online-code').onkeydown = e => { if (e.key === 'Enter') join(); };

  // 手动连接。
  const mycode = byId<HTMLTextAreaElement>('online-mycode');
  const paste = byId<HTMLTextAreaElement>('online-paste');
  const go = byId<HTMLButtonElement>('online-paste-go');
  byId('online-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(mycode.value); say('已复制，发给对方'); } catch {
      mycode.select(); say('请长按选中后复制');
    }
  };
  function manualBox(tip: string, showMine: boolean, showPaste: boolean) {
    byId('online-manual-box').hidden = false;
    byId('online-manual-tip').textContent = tip;
    byId('online-mycode-row').hidden = !showMine;
    byId('online-paste-row').hidden = !showPaste;
    paste.value = '';
    go.disabled = false;
    byId('online-manual-box').scrollIntoView({ block: 'nearest' });
  }
  byId('online-manual-host').onclick = async () => {
    reset(); setBusy(true);
    abort = new AbortController();
    say('正在生成连接码…');
    try {
      const h = await manualHost(abort.signal);
      mycode.value = h.code;
      manualBox('① 复制下面的连接码发给对方；② 把对方发回的回复码粘贴到下面', true, true);
      say('等对方的回复码…');
      go.onclick = async () => {
        go.disabled = true;
        try {
          say('正在连接…');
          connected(await h.accept(paste.value), 0);
        } catch (e) {
          if (e instanceof NetFail && e.code === 'code') { go.disabled = false; say(e.message, true); } else failed(e);
        }
      };
    } catch (e) { failed(e); }
  };
  byId('online-manual-guest').onclick = () => {
    reset(); setBusy(true);
    abort = new AbortController();
    manualBox('把房主发来的连接码粘贴到下面', false, true);
    say('');
    const signal = abort.signal;
    go.onclick = async () => {
      go.disabled = true;
      try {
        const g = await manualGuest(paste.value, signal);
        mycode.value = g.code;
        manualBox('复制下面的回复码发给房主，等房主粘贴', true, false);
        say('等房主粘贴回复码…');
        g.link.then(l => connected(l, 1), failed);
      } catch (e) {
        if (e instanceof NetFail && e.code === 'code') { go.disabled = false; say(e.message, true); } else failed(e);
      }
    };
  };

  /** 连上之后：互发 hello，房主定种子发 start。 */
  function connected(l: Link, role: 0 | 1) {
    link = l;
    abort = null;
    byId('online-room').hidden = true;
    byId('online-manual-box').hidden = true;
    say('已连接，正在核对双方游戏版本…');
    const lineup = api.lineupOf(club);
    const deck = api.deck();
    const mine: Hello = { club: club.id, lineup, team: teamSetup(club.squad, lineup), deck };
    let theirs: Hello | null = null;
    const bad = (text: string) => { l.close(); link = null; setBusy(false); say(text, true); };
    l.onclose = () => { if (link === l) bad('对方断开了连接'); };
    l.onmessage = (msg: NetMsg) => {
      if (msg.k === 'hello') {
        if (msg.v !== NET_VERSION || msg.fp !== fp()) { bad('两边游戏版本不同，请用同一个 game.html'); return; }
        const c = clubById(msg.club);
        try {
          validateDeck(msg.deck as CardId[]);
          if (!c || validateLineup(c.squad, msg.lineup as Lineup)) throw new Error('lineup');
        } catch { bad('对方的阵容或卡组无效'); return; }
        theirs = { club: msg.club, lineup: msg.lineup as Lineup, team: msg.team as TeamSetup, deck: msg.deck as CardId[] };
        if (role === 0) {
          const a = new Uint32Array(1);
          crypto.getRandomValues(a);
          const seed = a[0];
          l.send({ k: 'start', seed });
          begin(seed);
        }
      } else if (msg.k === 'start' && role === 1 && theirs) begin(msg.seed >>> 0);
    };
    l.send({ k: 'hello', v: NET_VERSION, fp: fp(), club: mine.club, lineup: mine.lineup, team: mine.team, deck: mine.deck });
    function begin(seed: number) {
      const hellos: [Hello, Hello] = role === 0 ? [mine, theirs!] : [theirs!, mine];
      link = null; // 交给比赛
      setBusy(false);
      say('');
      api.start({ link: l, role, seed, hellos, clubs: [clubById(hellos[0].club)!, clubById(hellos[1].club)!] });
    }
  }

  function open() {
    showStep('step-online');
    renderTeam();
    if (!busy) say('');
  }
  return { open, reset, busy: () => busy };
}
