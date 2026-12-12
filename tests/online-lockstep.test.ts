// 第 10 步规格 online-v1.md 验收 1–3：锁步同步、校验、掉线、准备关口。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Lockstep, NET_VERSION, engineFingerprint, onlineOptions } from '../src/net/lockstep';
import type { NetMsg } from '../src/net/lockstep';
import { hashMatch, replayMatch } from '../src/sim/match';
import { presetDecks } from '../src/sim/cards';
import { clubs, defaultLineup } from '../src/data/index';
import { teamSetup } from '../src/sim/roster';
import { runPair } from './helpers/netsim';

const club = (id: string) => clubs.find(c => c.id === id)!;
const teams = [teamSetup(club('real').squad, defaultLineup(club('real'))),
  teamSetup(club('arsenal').squad, defaultLineup(club('arsenal')))] as const;
const options = (seed: number) => onlineOptions(seed, teams, [presetDecks.player, presetDecks.hard]);

test('验收 1：抖动网络下整场两边一致，且等于合并指令重放', () => {
  for (const seed of [1, 2]) {
    const { a, b, sent } = runPair({ options: options(seed), seed, latency: [20, 300] });
    assert.equal(a.error, null); assert.equal(b.error, null);
    assert.ok(a.match.finished && b.match.finished, 'both finished');
    assert.ok(sent[0] >= 30 && sent[1] >= 30, `commands ${sent}`);
    const h = hashMatch(a.match);
    assert.equal(hashMatch(b.match), h);
    const replay = a.match.getReplay();
    assert.equal(replay.commands.length, b.match.getReplay().commands.length);
    assert.equal(hashMatch((() => { const m = replayMatch(replay.options, replay.commands); while (m.step()); return m; })()), h);
    // 两队的指令都真的生效过（不是全被拒）。
    for (const team of [0, 1]) {
      assert.ok(a.match.state.events.some(e => e.type === 'card_played' && e.team === team), 'cards played ' + team);
    }
  }
});

test('验收 2：篡改一边状态，100 tick 内报不同步', () => {
  let tampered = -1;
  const { a, b } = runPair({
    options: options(3), seed: 3, readyDelay: () => 0,
    onFrame: (_now, x) => {
      if (tampered < 0 && x.match.tick >= 150) { x.match.sim.state.players[3].x += 1; tampered = x.match.tick; }
      return !(x.error || (tampered >= 0 && x.match.tick > tampered + 200));
    },
  });
  assert.ok(tampered >= 150);
  assert.ok(a.error === 'desync' || b.error === 'desync', `errors ${a.error} ${b.error}`);
  const at = Math.max(a.errorTick, b.errorTick);
  assert.ok(at > tampered && at <= tampered + 100, `tamper ${tampered} detected ${at}`);
});

test('验收 2：心跳每秒一次，10 秒收不到判掉线；离开通知对方；版本与指纹', () => {
  const out: NetMsg[] = [];
  const l = new Lockstep(options(4), 0, m => out.push(m), 0);
  for (let t = 0; t <= 10_000; t += 100) assert.equal(l.pulse(t), null);
  assert.equal(out.filter(m => m.k === 'p').length, 10);
  assert.equal(l.pulse(10_200), 'timeout');
  const m2 = new Lockstep(options(4), 1, () => {}, 0);
  m2.receive({ k: 'bye' }, 5);
  assert.equal(m2.error, 'left');
  // 对方发来已封口范围内的指令 = 协议错误。
  const m3 = new Lockstep(options(4), 1, () => {}, 0);
  m3.receive({ k: 'c', t: 2, cmd: { type: 'tactic', field: 'mentality', value: 1 } }, 1);
  assert.equal(m3.error, 'protocol');
  assert.equal(engineFingerprint(), engineFingerprint());
  assert.match(NET_VERSION, /^pf-net-\d+$/);
});

test('验收 3：开球前和中场都要两边准备好；一边不准备另一边停住', () => {
  let stuck = 0;
  const { a, b } = runPair({
    options: options(5), seed: 5,
    readyDelay: (side, stage) => (side === 1 && stage === 1 ? 20_000 : 0),
    onFrame: (now, x, y) => {
      const half = x.match.sim.state.halfTicks;
      if (x.match.tick === half && y.match.tick === half && x.isReady(1, 'me') && !x.isReady(1, 'them')) {
        assert.equal(x.canStep(), false);
        assert.equal(x.gate, 1);
        stuck = Math.max(stuck, now);
      }
      return true;
    },
  });
  assert.ok(stuck > 0, 'host waited at half time');
  assert.equal(a.error, null);
  assert.ok(a.match.finished && b.match.finished);
  assert.equal(hashMatch(a.match), hashMatch(b.match));
  // 没准备时不能开球。
  const l = new Lockstep(options(6), 0, () => {}, 0);
  assert.equal(l.canStep(), false);
  l.ready(0);
  assert.equal(l.canStep(), false);
  l.receive({ k: 'ready', stage: 0 });
  assert.equal(l.canStep(), true);
});
