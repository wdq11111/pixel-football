// 第 10 步浏览器检查（规格 online-v1.md 验收 4–7）：两个页面联机对战。
// 运行：npm run step10-check（= npm run build && node --import tsx tests/online-check.cjs [dist/game.html]）
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { replayMatch, hashMatch } = require('../src/sim/match.ts');
const { startMockSignal } = require('./helpers/mock-signal.cjs');

const out = path.resolve('reports/step10');
fs.mkdirSync(out, { recursive: true });
const filepath = path.resolve(process.argv[2] ?? 'dist/game.html');
const results = [];
const ok = (name, detail = '') => { const t = `✓ ${name}${detail ? '：' + detail : ''}`; results.push(t); console.log(t); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function open(browser, viewport, query = '', init = null) {
  const context = await browser.newContext({ hasTouch: true, viewport });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    localStorage.setItem('pf-ice', '[]'); // 无外网：只用本机候选
    let callback, now = 1;
    window.requestAnimationFrame = cb => { callback = cb; return 1; };
    window.advanceGame = (frames, ms = 1000 / 60) => {
      for (let i = 0; i < frames; i++) {
        const next = callback;
        if (!next) throw new Error('animation callback missing');
        callback = undefined;
        now += ms;
        next(now);
      }
    };
  });
  if (init) await page.addInitScript(init);
  await page.goto(pathToFileURL(filepath).href + query);
  await page.waitForFunction(() => window.game);
  return { page, errors, context };
}
const adv = (page, n, ms) => page.evaluate(([k, t]) => window.advanceGame(k, t), [n, ms]);
const tick = page => page.evaluate(() => window.game.match().tick);
async function toOnline(page, club) {
  await page.locator('#menu-online').click();
  await page.locator('#step-online').waitFor();
  if (club) await page.locator('#online-club').selectOption(club);
}
/** 两边一起推进，直到 cond(a, b) 为真。 */
async function both(a, b, cond, limit = 4000, ms = 250) {
  for (let i = 0; i < limit; i++) {
    await adv(a, 1, ms); await adv(b, 1, ms);
    if (await cond()) return i;
  }
  throw new Error('推进超时');
}

async function manualConnect(A, B) {
  await toOnline(A.page, 'real');
  await toOnline(B.page, 'bayern');
  await A.page.locator('#online-manual-host').click();
  await A.page.waitForFunction(() => document.getElementById('online-mycode').value.startsWith('PF1'), null, { polling: 100 });
  const offer = await A.page.locator('#online-mycode').inputValue();
  await B.page.locator('#online-manual-guest').click();
  await B.page.locator('#online-paste').fill('乱码');
  await B.page.locator('#online-paste-go').click();
  await B.page.waitForFunction(() => document.getElementById('online-status').textContent.includes('无效'), null, { polling: 100 });
  await B.page.locator('#online-paste').fill(offer);
  await B.page.locator('#online-paste-go').click();
  await B.page.waitForFunction(() => document.getElementById('online-mycode').value.startsWith('PF1') && !document.getElementById('online-mycode-row').hidden, null, { polling: 100 });
  const answer = await B.page.locator('#online-mycode').inputValue();
  await A.page.locator('#online-paste').fill(answer);
  await A.page.locator('#online-paste-go').click();
  try {
    for (const P of [A, B]) await P.page.locator('#prematch').waitFor({ timeout: 20000 });
  } catch (e) {
    for (const P of [A, B]) console.log(await P.page.locator('#online-status').textContent(), P.errors);
    throw e;
  }
  return { offer: offer.length, answer: answer.length };
}

async function main() {
  const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const signal = await startMockSignal();
  const q = `?signal=ws://127.0.0.1:${signal.port}/peerjs`;
  try {
    // —— 验收 7：在线对战页两种屏幕 ——
    for (const viewport of [{ width: 1180, height: 820 }, { width: 844, height: 390 }]) {
      const P = await open(browser, viewport);
      await toOnline(P.page);
      await P.page.locator('#online-manual-host').click();
      await P.page.waitForFunction(() => document.getElementById('online-mycode').value.startsWith('PF1'), null, { polling: 100 });
      const r = await P.page.evaluate(() => {
        const small = [...document.querySelectorAll('#step-online button, #step-online select, #step-online input')]
          .filter(e => e.offsetParent && !e.closest('[hidden]'))
          .map(e => { const b = e.getBoundingClientRect(); return { id: e.id, w: b.width, h: b.height }; })
          .filter(b => b.w < 43.99 || b.h < 43.99);
        return { small, scroll: document.documentElement.scrollWidth > innerWidth };
      });
      assert.deepEqual(r.small, [], JSON.stringify(r.small));
      assert.equal(r.scroll, false);
      await P.page.screenshot({ path: path.join(out, `online-${viewport.width}.png`) });
      assert.deepEqual(P.errors, []);
      await P.context.close();
      ok(`验收 7 在线对战页 ${viewport.width}×${viewport.height}`, '可点元素 ≥ 44、无横向滚动');
    }

    // —— 验收 4：手动连接码 + 整场对战 ——
    const A = await open(browser, { width: 1180, height: 820 });
    const B = await open(browser, { width: 844, height: 390 });
    const sizes = await manualConnect(A, B);
    ok('验收 4 手动连接码连上', `连接码 ${sizes.offer} 字、回复码 ${sizes.answer} 字；乱码会提示无效`);
    const info = await Promise.all([A, B].map(P => P.page.evaluate(() => ({
      me: window.game.me(), vs: document.getElementById('prematch-vs').textContent,
      sides: window.game.sides().map(s => s.club.id), seed: window.game.match().options.seed,
    }))));
    assert.equal(info[0].me, 0); assert.equal(info[1].me, 1);
    assert.deepEqual(info[0].sides, ['real', 'bayern']); assert.deepEqual(info[1].sides, ['real', 'bayern']);
    assert.equal(info[0].seed, info[1].seed);
    ok('握手', `房主 0 队皇马、客人 1 队拜仁，种子一致（${info[0].seed}）：${info[0].vs}`);

    // 只有一边点开始：不开球。
    await A.page.locator('#prematch-start').click();
    for (let i = 0; i < 12; i++) { await adv(A.page, 1, 250); await adv(B.page, 1, 250); await sleep(120); }
    assert.equal(await tick(A.page), 0);
    const waitText = await A.page.evaluate(() => !document.getElementById('net-wait').hidden && document.getElementById('net-wait').textContent);
    assert.ok(waitText && waitText.includes('开始'), String(waitText));
    await B.page.locator('#prematch-start').click();
    await both(A.page, B.page, async () => (await tick(A.page)) > 40 && (await tick(B.page)) > 40);
    ok('开球要两边都点开始', `只点一边时停在 0 tick、提示「${waitText}」`);

    // 客人在界面上出一张牌（点卡再点球场）。
    const guestCard = await B.page.evaluate(() => {
      const m = window.game.match();
      const hand = m.state.sides[1].hand;
      return hand.findIndex((id, i) => m.canPlay(1, i).ok && window.game.cardTarget(id) !== 'opponent');
    });
    assert.ok(guestCard >= 0, '客人能出的牌');
    const playedBefore = await B.page.evaluate(() => window.game.match().state.sides[1].plays);
    await B.page.locator('#hand .card').nth(guestCard).click();
    await B.page.locator('#view').click({ position: { x: 420, y: 200 } });
    await both(A.page, B.page, async () => (await A.page.evaluate(() => window.game.match().state.sides[1].plays)) > playedBefore, 200);
    ok('客人用卡栏出牌，两边都生效', '1 队出牌数 +1');

    // 两边各下一些指令（战术、球员指令、换人、出牌）。
    const issue = (P, team) => P.page.evaluate(team => {
      const g = window.game, m = g.match(), s = m.sim.state;
      const mine = s.players.filter(p => p.team === team && p.onPitch && !p.goalkeeper);
      const bench = s.players.filter(p => p.team === team && !p.onPitch && !p.used && !p.goalkeeper);
      const sent = [];
      const hand = m.state.sides[team].hand.findIndex((_, i) => m.canPlay(team, i).ok);
      if (hand >= 0) sent.push(g.submit({ type: 'playCard', handIndex: hand, targetPlayerId: s.players.find(p => p.team !== team && p.onPitch && !p.goalkeeper).id }));
      sent.push(g.submit({ type: 'tactic', field: 'mentality', value: [1, -1, 2, 0][Math.floor(m.tick / 700) % 4] }));
      sent.push(g.submit({ type: 'instruction', playerId: mine[m.tick % mine.length].id, kind: 'forward_run' }));
      if (bench.length && m.tick > 1500 && m.state.sides[team].subsUsed < 2) sent.push(g.submit({ type: 'substitute', outPlayerId: mine[2].id, inPlayerId: bench[0].id }));
      return sent.filter(Boolean).length;
    }, team);
    let sent = [0, 0];
    const half = await A.page.evaluate(() => window.game.match().sim.state.halfTicks);
    while ((await tick(A.page)) < half - 10) {
      sent[0] += await issue(A, 0); sent[1] += await issue(B, 1);
      await both(A.page, B.page, async () => true, 1);
      for (let i = 0; i < 40; i++) { await adv(A.page, 1, 250); await adv(B.page, 1, 250); }
    }
    // 中场：两边停住；房主先准备，客人不准备时房主等待。
    await both(A.page, B.page, async () => (await A.page.evaluate(() => window.game.match().sim.state.phase)) === 'interval'
      && (await B.page.evaluate(() => window.game.match().sim.state.phase)) === 'interval');
    const banner = await B.page.evaluate(() => [document.getElementById('banner').textContent, document.getElementById('play').textContent]);
    assert.ok(banner[0].includes('准备好了') && banner[1] === '准备好了', banner.join('|'));
    await A.page.locator('#play').click();
    for (let i = 0; i < 12; i++) { await adv(A.page, 1, 250); await adv(B.page, 1, 250); await sleep(120); }
    const atHalf = await tick(A.page);
    assert.equal(atHalf, half);
    const halfWait = await A.page.evaluate(() => document.getElementById('net-wait').textContent);
    assert.ok(halfWait.includes('准备'), halfWait);
    await B.page.locator('#play').click();
    await both(A.page, B.page, async () => (await tick(A.page)) > half + 20);
    ok('中场两边都准备好才开下半场', `房主先准备时停在第 ${atHalf} tick，提示「${halfWait}」`);
    while (!(await A.page.evaluate(() => window.game.match().finished))) {
      const t = await tick(A.page);
      if (t < half * 2 - 20) { sent[0] += await issue(A, 0); sent[1] += await issue(B, 1); }
      for (let i = 0; i < 40; i++) { await adv(A.page, 1, 250); await adv(B.page, 1, 250); }
    }
    await both(A.page, B.page, async () => (await B.page.evaluate(() => window.game.match().finished)), 200);
    for (let i = 0; i < 20; i++) { await adv(A.page, 1, 250); await adv(B.page, 1, 250); await sleep(10); }
    const end = await Promise.all([A, B].map(P => P.page.evaluate(() => ({
      hash: window.game.hashMatch(), replay: window.game.match().getReplay(), score: window.game.match().sim.state.score,
      outro: !document.getElementById('outro').hidden, title: document.getElementById('outro-title').textContent,
      final: document.getElementById('final').textContent, exit: !document.getElementById('online-exit').hidden,
      again: !document.getElementById('again').hidden, error: window.game.online().lock.error,
    }))));
    assert.equal(end[0].hash, end[1].hash);
    const m = replayMatch(end[0].replay.options, end[0].replay.commands);
    while (m.step());
    assert.equal(hashMatch(m), end[0].hash);
    for (const e of end) {
      assert.ok(e.outro && e.exit && !e.again, JSON.stringify({ ...e, replay: 0 }));
      assert.equal(e.error, null);
      assert.equal(e.title, '在线对战 · 全场结束');
    }
    const cmds = end[0].replay.commands;
    const plays = [0, 1].map(t => m.state.events.filter(e => e.type === 'card_played' && e.team === t).length);
    const subs = [0, 1].map(t => m.state.sides[t].subsUsed);
    assert.ok(plays[0] >= 3 && plays[1] >= 3 && subs[0] >= 1 && subs[1] >= 1, `${plays} ${subs}`);
    await A.page.screenshot({ path: path.join(out, 'online-final-1180.png') });
    await B.page.screenshot({ path: path.join(out, 'online-final-844.png') });
    ok('验收 4 整场对战两边一致', `比分 ${end[0].final}；两边哈希相同且等于 Node 重放；指令 ${cmds.length} 条，出牌 ${plays.join('/')}、换人 ${subs.join('/')}`);
    await A.page.locator('#online-exit').click();
    await B.page.locator('#online-exit').click();
    for (const P of [A, B]) assert.ok(await P.page.locator('#step-menu').isVisible());
    assert.deepEqual(A.errors, []); assert.deepEqual(B.errors, []);
    await A.context.close(); await B.context.close();
    ok('终场「回菜单」', '两边回到主菜单，无页面错误');

    // —— 验收 5：房间码（本地仿真信令）——
    const C = await open(browser, { width: 1180, height: 820 }, q);
    const D = await open(browser, { width: 1180, height: 820 }, q);
    await toOnline(D.page);
    await D.page.locator('#online-code').fill('ZZZZZ2');
    await D.page.locator('#online-join').click();
    await D.page.waitForFunction(() => document.getElementById('online-status').textContent.includes('找不到'), null, { polling: 100, timeout: 15000 });
    ok('验收 5 房间不存在', await D.page.locator('#online-status').textContent());
    await toOnline(C.page, 'psg');
    await C.page.locator('#online-host').click();
    await C.page.waitForFunction(() => document.getElementById('online-room-code').textContent.length === 6, null, { polling: 100 });
    const code = await C.page.locator('#online-room-code').textContent();
    await D.page.locator('#online-code').fill(code.toLowerCase().slice(0, 3) + '-' + code.slice(3));
    await D.page.locator('#online-join').click();
    for (const P of [C, D]) await P.page.locator('#prematch').waitFor({ timeout: 20000 });
    ok('验收 5 房间码建房/加入', `房间码 ${code}（小写加横线也能认）；信令记录 ${signal.log.map(x => x[0]).join(',')}`);
    // 掉线：客人切到后台（不再跑帧）超过 10 秒。
    await C.page.locator('#prematch-start').click();
    await D.page.locator('#prematch-start').click();
    await both(C.page, D.page, async () => (await tick(C.page)) > 100);
    const t0 = Date.now();
    await C.page.waitForFunction(() => { window.advanceGame(1, 50); return !document.getElementById('outro').hidden; }, null, { polling: 100, timeout: 20000 });
    const lost = (Date.now() - t0) / 1000;
    const why = await C.page.locator('#final-stats').textContent();
    assert.ok(why.includes('掉线') && lost <= 12, `${why} ${lost}`);
    await adv(D.page, 3, 50);
    await D.page.waitForFunction(() => { window.advanceGame(1, 50); return !document.getElementById('outro').hidden; }, null, { polling: 100, timeout: 15000 });
    ok('验收 6 掉线', `客人 ${lost.toFixed(1)} 秒没回应 → 房主提示「${why}」；客人回来后提示「${await D.page.locator('#final-stats').textContent()}」`);
    assert.deepEqual(C.errors, []); assert.deepEqual(D.errors, []);
    await C.context.close(); await D.context.close();

    // —— 验收 6：离开、版本不同 ——
    const E = await open(browser, { width: 1180, height: 820 }, q);
    const F = await open(browser, { width: 1180, height: 820 }, q);
    await manualConnect(E, F);
    await E.page.locator('#prematch-start').click(); await F.page.locator('#prematch-start').click();
    await both(E.page, F.page, async () => (await tick(E.page)) > 60);
    await E.page.evaluate(() => document.getElementById('reset').click());
    assert.ok(await E.page.locator('#step-menu').isVisible());
    await F.page.waitForFunction(() => { window.advanceGame(1, 50); return !document.getElementById('outro').hidden; }, null, { polling: 100, timeout: 10000 });
    const leftWhy = await F.page.locator('#final-stats').textContent();
    assert.ok(leftWhy.includes('离开'), leftWhy);
    ok('验收 6 离开对战', `房主点「离开对战」→ 客人提示「${leftWhy}」`);
    await E.context.close(); await F.context.close();
    const G = await open(browser, { width: 1180, height: 820 });
    const H = await open(browser, { width: 1180, height: 820 }, '', () => {
      const send = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (data) {
        if (typeof data === 'string' && data.includes('"k":"hello"')) data = data.replace(/"v":"[^"]*"/, '"v":"pf-net-0"');
        return send.call(this, data);
      };
    });
    await toOnline(G.page); await toOnline(H.page);
    await G.page.locator('#online-manual-host').click();
    await G.page.waitForFunction(() => document.getElementById('online-mycode').value.startsWith('PF1'), null, { polling: 100 });
    await H.page.locator('#online-manual-guest').click();
    await H.page.locator('#online-paste').fill(await G.page.locator('#online-mycode').inputValue());
    await H.page.locator('#online-paste-go').click();
    await H.page.waitForFunction(() => !document.getElementById('online-mycode-row').hidden, null, { polling: 100 });
    await G.page.locator('#online-paste').fill(await H.page.locator('#online-mycode').inputValue());
    await G.page.locator('#online-paste-go').click();
    await G.page.waitForFunction(() => document.getElementById('online-status').textContent.includes('版本'), null, { polling: 100, timeout: 20000 });
    ok('验收 6 版本不同', await G.page.locator('#online-status').textContent());
    await G.context.close(); await H.context.close();
  } finally {
    await signal.close();
    await browser.close();
  }
  fs.writeFileSync(path.join(out, 'online-check.txt'), results.join('\n') + '\n');
}

main().catch(e => { console.error(e); process.exit(1); });
