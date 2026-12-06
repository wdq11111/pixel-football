import { DT, X, Y, POST, Simulation, formations } from '../sim/index';
import type { Command, Formation, Instruction, Level, Tactics, Team } from '../sim/index';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
const canvas = byId<HTMLCanvasElement>('pitch');
const ctx = canvas.getContext('2d')!;
const play = byId<HTMLButtonElement>('play');
const seed = byId<HTMLInputElement>('seed');
const player = byId<HTMLSelectElement>('player');
const mark = byId<HTMLSelectElement>('mark');
const instruction = byId<HTMLSelectElement>('instruction');
const send = byId<HTMLButtonElement>('send');
const colors = ['#4c9df5', '#ed756d'];
const names = ['蓝队', '红队'];
const eventNames = {
  kickoff: '开球', throw_in: '界外球', goal_kick: '球门球', corner: '角球', free_kick: '任意球',
  indirect_free_kick: '间接任意球', pass: '传球', shot: '射门', save: '扑救', goal: '进球',
  out: '出界', foul: '犯规', yellow: '黄牌', red: '红牌', offside: '越位',
  substitution: '换人', half_time: '半场结束', full_time: '全场结束', command_rejected: '指令未执行',
};
let sim = new Simulation({ seed: 42 });
let running = false;
let rate = 1;
let accumulator = 0;
let last = 0;
let selected = -1;
let rosterSignature = '';
let width = 0, height = 0, scale = 1;

function queue(cmd: Command) {
  if (sim.state.phase !== 'finished') sim.queueCommand(cmd);
}
const tacticInputs: HTMLSelectElement[] = [];
for (const team of [0, 1] as const) {
  const group = byId('tactics-' + team);
  const add = <T extends string>(label: string, options: readonly (readonly [T, string])[], initial: () => T,
                                onChange: (value: T) => void) => {
    const wrap = document.createElement('label');
    wrap.textContent = label;
    const select = document.createElement('select');
    for (const [value, title] of options) select.add(new Option(title, value));
    select.value = initial();
    select.addEventListener('change', () => onChange(select.value as T));
    select.addEventListener('reset-tactics', () => { select.value = initial(); });
    wrap.append(select);
    group.append(wrap);
    tacticInputs.push(select);
  };
  const levels: [Level, string][] = [['low', '低'], ['mid', '中'], ['high', '高']];
  const base = () => ({ team, targetTick: sim.state.tick });
  add<Formation>('阵型', formations.map(f => [f, f]), () => sim.state.tactics[team].formation,
    formation => queue({ ...base(), type: 'setFormation', formation }));
  add<Tactics['style']>('风格', [['possession', '控球'], ['counter', '反击'], ['direct', '直传']],
    () => sim.state.tactics[team].style, value => queue({ ...base(), type: 'setTactic', field: 'style', value }));
  add('逼抢', levels, () => sim.state.tactics[team].pressing,
    value => queue({ ...base(), type: 'setTactic', field: 'pressing', value }));
  add('防线', levels, () => sim.state.tactics[team].defensiveLine,
    value => queue({ ...base(), type: 'setTactic', field: 'defensiveLine', value }));
}

function roster(force = false) {
  const active = sim.state.players.filter(p => p.onPitch);
  const signature = active.map(p => p.id).join(',');
  if (signature === rosterSignature && !force) return;
  rosterSignature = signature;
  const chosen = active.find(p => p.id === selected);
  selected = chosen?.id ?? -1;
  player.replaceChildren(new Option('选择球员', '-1'));
  mark.replaceChildren();
  for (const p of active) {
    const title = names[p.team] + ' ' + p.number + ' 号';
    player.add(new Option(title, String(p.id)));
    if (chosen && p.team !== chosen.team) mark.add(new Option(title, String(p.id)));
  }
  player.value = String(selected);
  send.disabled = !chosen || sim.state.phase === 'finished';
}

player.onchange = () => { selected = Number(player.value); roster(true); };
instruction.onchange = () => { byId('mark-label').hidden = instruction.value !== 'man_mark'; };
send.onclick = () => {
  const p = sim.state.players[selected];
  if (!p?.onPitch || (instruction.value === 'man_mark' && !mark.value)) return;
  const kind = (instruction.value || null) as Instruction | null;
  queue({ type: 'playerInstruction', team: p.team as Team, targetTick: sim.state.tick, playerId: p.id, kind,
    targetPlayerId: kind === 'man_mark' ? Number(mark.value) : undefined });
  byId('message').textContent = running ? '已排入下一步' : '已排队，继续播放后执行';
};

play.onclick = () => { if (sim.state.phase !== 'finished') running = !running; updateControls(); };
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-speed]')) {
  button.onclick = () => {
    rate = Number(button.dataset.speed);
    for (const option of document.querySelectorAll('[data-speed]')) {
      option.setAttribute('aria-pressed', String(option === button));
    }
  };
}
byId('reset').onclick = () => {
  if (!seed.reportValidity() || seed.value === '') return;
  sim = new Simulation({ seed: Number(seed.value) });
  selected = -1;
  running = false;
  accumulator = 0;
  for (const input of tacticInputs) input.dispatchEvent(new Event('reset-tactics'));
  byId('message').textContent = '';
  roster(true);
  updateControls();
};

function updateControls() {
  const finished = sim.state.phase === 'finished';
  play.disabled = finished;
  play.textContent = running ? '暂停' : sim.state.tick ? '继续' : '开始';
  for (const el of tacticInputs) el.disabled = finished;
  send.disabled = finished || selected < 0;
}
const time = (seconds: number) => {
  const n = Math.floor(seconds);
  return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
};
const screenX = (x: number) => width / 2 + x * scale;
const screenY = (y: number) => height / 2 + y * scale;

canvas.onpointerup = event => {
  const rect = canvas.getBoundingClientRect();
  let best = Infinity;
  let nearest = -1;
  for (const p of sim.state.players) if (p.onPitch) {
    const x = event.clientX - rect.left - canvas.clientLeft - screenX(p.x);
    const y = event.clientY - rect.top - canvas.clientTop - screenY(p.y);
    if (Math.abs(x) > 22 || Math.abs(y) > 22) continue;
    const d = x * x + y * y;
    if (d < best) { nearest = p.id; best = d; }
  }
  if (nearest >= 0) { selected = nearest; roster(true); }
};
new ResizeObserver(() => {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  scale = Math.min(width / 115, height / 77) || 1;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}).observe(canvas);

function dot(x: number, y: number, radius: number, fill: string, border?: string) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  if (border) { ctx.strokeStyle = border; ctx.stroke(); }
}
function draw() {
  ctx.clearRect(0, 0, width, height);
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = i % 2 ? '#35754c' : '#3b8252';
    ctx.fillRect(screenX(-X + i * X / 6), screenY(-Y), X * scale / 6 + 0.3, Y * 2 * scale);
  }
  ctx.strokeStyle = '#d5efda';
  ctx.lineWidth = Math.max(1, scale * 0.24);
  ctx.strokeRect(screenX(-X), screenY(-Y), X * 2 * scale, Y * 2 * scale);
  ctx.beginPath();
  ctx.moveTo(screenX(0), screenY(-Y));
  ctx.lineTo(screenX(0), screenY(Y));
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(screenX(0), screenY(0), 9.15 * scale, 0, Math.PI * 2);
  ctx.stroke();
  dot(screenX(0), screenY(0), 2, '#d5efda');
  for (const side of [-1, 1]) {
    const box = (inset: number, radius: number) =>
      ctx.strokeRect(screenX(side === 1 ? X - inset : -X), screenY(-radius), inset * scale, radius * 2 * scale);
    box(16.5, 20.16);
    box(5.5, 9.16);
    ctx.strokeRect(screenX(side === 1 ? X : -X - 2.4), screenY(-POST), 2.4 * scale, POST * 2 * scale);
    dot(screenX(side * (X - 11)), screenY(0), 2, '#d5efda');
  }
  const { players, ball } = sim.getSnapshot();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const radius = Math.max(6.5, scale * 1.35);
  ctx.font = '700 ' + Math.max(9, radius * 1.3) + 'px system-ui';
  for (const p of players) {
    const x = screenX(p.x), y = screenY(p.y);
    if (p.id === selected) dot(x, y, radius + 4, '#ffe391');
    dot(x, y, radius, colors[p.team], '#0c251d');
    ctx.fillStyle = '#081b17';
    ctx.fillText(String(p.number), x, y + 0.3);
    if (p.yellows) {
      ctx.fillStyle = '#ffe391'; ctx.fillRect(x + radius - 1, y - radius - 2, 4, 6);
    }
  }
  const x = screenX(ball.x), y = screenY(ball.y);
  const r = Math.max(3, scale * 0.51);
  dot(x + 1 + ball.z * scale * .15, y + 2, r + 1, 'rgba(7,27,15,.53)');
  dot(x, y - ball.z * scale * .82, r, '#fff', '#1a362c');
}

let previousTick = -1;
function frame(now: number) {
  const elapsed = last ? Math.min(250, now - last) : 0;
  last = now;
  if (running) {
    accumulator += elapsed * rate;
    while (accumulator >= DT * 1000 && sim.state.phase !== 'finished') {
      sim.step();
      accumulator -= DT * 1000;
    }
    if (sim.state.phase === 'finished') {
      running = false;
      updateControls();
    }
  }
  draw();
  const s = sim.state;
  const current = s.events[s.events.length - 1];
  if (s.tick !== previousTick || s.tick === 0) {
    previousTick = s.tick;
    byId('score').textContent = s.score.join('–');
    byId('clock').textContent = time(s.clock);
    byId('phase').textContent = { first: '上半场', interval: '中场', second: '下半场', finished: '全场结束' }[s.phase];
    const [a, b] = sim.getStats();
    byId('possession').textContent = '控球 ' + a.possession.toFixed(0) + '% / ' + b.possession.toFixed(0) + '%';
    byId('shots').textContent = '射门 ' + a.shots + ' / ' + b.shots;
    byId('last-event').textContent = time(current.clock) + ' · ' + eventNames[current.type] +
      (current.team === undefined ? '' : ' · ' + names[current.team]) +
      (current.type === 'pass' ? (current.success ? ' · 成功' : ' · 失败') : '');
    roster();
  }
  requestAnimationFrame(frame);
}

roster(true);
updateControls();
requestAnimationFrame(frame);
