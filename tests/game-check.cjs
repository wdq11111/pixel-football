// 等距画面浏览器检查（规格 iso-pixel-v1.md 验收 7、8）。
// 运行：npm run game-check（= npm run build && node --import tsx tests/game-check.cjs [dist/game.html]）
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { replayMatch, hashMatch } = require('../src/sim/match.ts');
const palette = require('../assets/pixel/palette.json').colors.map(c => c.toUpperCase());

const out = path.resolve('reports/step3');
fs.mkdirSync(out, { recursive: true });
const filepath = path.resolve(process.argv[2] ?? 'dist/game.html');
const results = [];
const ok = (name, detail = '') => { results.push(`✓ ${name}${detail ? '：' + detail : ''}`); console.log(`✓ ${name}${detail ? '：' + detail : ''}`); };

async function open(browser, viewport, dpr = 1) {
  const context = await browser.newContext({ offline: true, hasTouch: true, viewport, deviceScaleFactor: dpr });
  const page = await context.newPage();
  const external = [], errors = [];
  page.on('request', r => { if (/^https?:/.test(r.url())) external.push(r.url()); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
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
  await page.goto(pathToFileURL(filepath).href);
  await page.waitForFunction(() => window.game);
  // 第 5 步起先到主菜单：从「友谊赛」进入原来的赛前三步。
  if (await page.locator('#menu-friendly').isVisible()) await page.locator('#menu-friendly').click();
  await page.waitForFunction(() => document.querySelectorAll('#hand .card').length === 4);
  return { page, external, errors, context };
}
/** 第 4 步起赛前有三步：没选过球队时先选阿森纳、用默认阵容，走到「选对手」。 */
async function toStart(page) {
  if (await page.locator('#step-club').isVisible()) await page.locator('[data-club="arsenal"]').first().tap();
  if (await page.locator('#step-lineup').isVisible()) await page.locator('#lineup-next').tap();
}
const adv = (page, n, ms) => page.evaluate(([k, t]) => window.advanceGame(k, t), [n, ms ?? 1000 / 60]);
const st = page => page.evaluate(() => {
  const m = window.game.match();
  return { tick: m.tick, phase: m.sim.state.phase, events: m.state.events, ready: m.state.sides[0].instructionReady,
    hand: m.state.sides[0].hand, score: m.sim.state.score, zoom: window.game.camera().zoom, mode: window.game.camera().mode };
});
async function hitSizes(page) {
  return page.evaluate(() => {
    const els = [...document.querySelectorAll('button, select, input')].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    const rects = els.map(el => el.getBoundingClientRect());
    return { minW: Math.min(...rects.map(r => r.width)), minH: Math.min(...rects.map(r => r.height)),
      overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight };
  });
}
async function paletteCheck(page) {
  return page.evaluate(pal => {
    const r = window.game.renderer;
    const data = r.buffer.getContext('2d').getImageData(0, 0, r.bw, r.bh).data;
    const set = new Set(pal);
    const bad = new Map();
    const hex = v => v.toString(16).padStart(2, '0').toUpperCase();
    for (let i = 0; i < data.length; i += 4) {
      const c = '#' + hex(data[i]) + hex(data[i + 1]) + hex(data[i + 2]);
      if (!set.has(c)) bad.set(c, (bad.get(c) ?? 0) + 1);
    }
    return { pixels: data.length / 4, bad: [...bad].slice(0, 5) };
  }, palette);
}

(async () => {
  const html = fs.readFileSync(filepath, 'utf8');
  assert.equal([...html.matchAll(/<script\b/g)].length, 1, '单个内联脚本');
  assert(!/<script\b[^>]*\bsrc=|<link\b[^>]*\bhref=/i.test(html), '无外部脚本/样式');
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const { page, external, errors } = await open(browser, { width: 1180, height: 820 });
    await adv(page, 2);
    await page.screenshot({ path: path.join(out, 'game-intro.png') });

    // h. 触控尺寸（赛前浮层）
    let geo = await hitSizes(page);
    assert(geo.minW >= 44 && geo.minH >= 44, `最小可点 ${geo.minW}x${geo.minH}`);
    assert.equal(geo.overflow, false);
    await toStart(page);
    await page.locator('#start').tap();
    await page.locator('[data-speed="4"]').click();
    await adv(page, 120);
    let s = await st(page);
    assert(s.tick > 100, '开始后比赛在走');

    // b. 缓冲区只有调色板颜色（第 1 次）
    const palChecks = [await paletteCheck(page)];

    // c. 点我方球员 → 轮盘 → 前插 → 冷却
    await page.locator('#play').click(); // 暂停
    await adv(page, 2);
    const pid = 6;
    let pt = await page.evaluate(id => window.game.screenOf(id), pid);
    await page.touchscreen.tap(pt.x, pt.y);
    assert.equal(await page.evaluate(() => document.querySelector('#wheel').hidden), false, '点我方球员弹出轮盘');
    const hint = await page.evaluate(() => document.querySelector('#wheel .hint').textContent);
    const number = await page.evaluate(id => window.game.match().sim.state.players[id].number, pid);
    assert(hint.startsWith(`${number} 号`), `轮盘是被点的球员（${hint}）`);
    await page.waitForTimeout(400);
    await page.locator('#wheel button[data-kind="forward_run"]').click();
    await page.locator('#play').click();
    await adv(page, 4);
    s = await st(page);
    assert(s.ready[pid] > s.tick, '指令已执行');
    await page.locator('#play').click();
    await adv(page, 1);
    pt = await page.evaluate(id => window.game.screenOf(id), pid);
    await page.touchscreen.tap(pt.x, pt.y);
    const fr = page.locator('#wheel button[data-kind="forward_run"]');
    assert(await fr.isDisabled(), '冷却中按钮禁用');
    assert.match(await fr.textContent(), /秒/);
    await page.touchscreen.tap(5, 300); // 空白处关掉
    ok('c 点人弹轮盘、下指令、冷却显示', hint);

    // d. 出牌：点卡-点场、拖卡、紧逼核心拖到对方球员
    const affordable = (except) => page.evaluate(ex => {
      const m = window.game.match();
      return m.state.sides[0].hand.findIndex((id, i) => id !== ex && m.canPlay(0, i).ok);
    }, except ?? null);
    const played = async () => (await st(page)).events.filter(e => e.type === 'card_played' && e.team === 0);
    const empty = await page.evaluate(() => { const v = window.game.camera().view; return { x: v.width * 0.5, y: v.top + 40 }; });
    await page.locator('#play').click();
    for (let k = 0; k < 300 && (await affordable('tight_mark')) < 0; k++) await adv(page, 10);
    await page.locator('#play').click();
    let i = await affordable('tight_mark');
    assert(i >= 0, '有能打的卡');
    await page.locator('#hand .card').nth(i).tap();
    await page.touchscreen.tap(empty.x, empty.y);
    await page.locator('#play').click();
    await adv(page, 3);
    // 引擎 v1.1：可能刚好碰上进球定格（定格期间模拟不走），多推进一会儿。
    for (let k = 0; k < 100 && !(await played()).length; k++) await adv(page, 10);
    assert.equal((await played()).length, 1, '点卡-点场出牌');
    for (let k = 0; k < 300 && (await affordable('tight_mark')) < 0; k++) await adv(page, 10);
    await page.locator('#play').click();
    i = await affordable('tight_mark');
    const box = await page.locator('#hand .card').nth(i).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    for (let k = 1; k <= 8; k++) await page.mouse.move(box.x + box.width / 2 + (empty.x - box.x - box.width / 2) * k / 8, box.y + box.height / 2 + (empty.y - box.y - box.height / 2) * k / 8);
    await page.mouse.up();
    await page.locator('#play').click();
    await adv(page, 3);
    for (let k = 0; k < 100 && (await played()).length < 2; k++) await adv(page, 10);
    assert.equal((await played()).length, 2, '拖卡出牌');
    // 紧逼核心：一直打别的卡循环手牌，直到它在手里且费用够
    let tight = -1;
    for (let k = 0; k < 900; k++) {
      const info = await page.evaluate(() => {
        const m = window.game.match();
        const side = m.state.sides[0];
        const t = side.hand.indexOf('tight_mark');
        return { t, ok: t >= 0 && m.canPlay(0, t, m.sim.state.players.find(p => p.team === 1 && p.onPitch && !p.goalkeeper).id).ok, energy: side.energy };
      });
      if (info.ok) { tight = info.t; break; }
      if (info.t < 0) {
        const j = await affordable('tight_mark');
        if (j >= 0) {
          await page.locator('#play').click();
          await page.locator('#hand .card').nth(j).tap();
          await page.touchscreen.tap(empty.x, empty.y);
          await page.locator('#play').click();
          await adv(page, 3);
          continue;
        }
      }
      await adv(page, 10);
    }
    assert(tight >= 0, '紧逼核心进入手牌且能打');
    await page.locator('#play').click();
    await adv(page, 1);
    const foe = await page.evaluate(() => {
      const g = window.game, m = g.match(), v = g.camera().view;
      const cands = m.sim.state.players.filter(p => p.team === 1 && p.onPitch && !p.goalkeeper)
        .map(p => ({ id: p.id, s: g.screenOf(p.id) }))
        .filter(c => c.s && c.s.x > 60 && c.s.x < v.width - 60 && c.s.y > v.top + 30 && c.s.y < v.height - v.bottom - 30);
      // 选离其他球员最远的一个，避免点到别人
      const all = m.sim.state.players.filter(p => p.onPitch).map(p => ({ id: p.id, s: g.screenOf(p.id) }));
      cands.sort((a, b) => Math.min(...all.filter(o => o.id !== b.id).map(o => Math.hypot(o.s.x - b.s.x, o.s.y - b.s.y))) - Math.min(...all.filter(o => o.id !== a.id).map(o => Math.hypot(o.s.x - a.s.x, o.s.y - a.s.y))));
      return cands[0];
    });
    assert(foe, '画面里有对方球员');
    const tbox = await page.locator('#hand .card').nth(tight).boundingBox();
    await page.mouse.move(tbox.x + tbox.width / 2, tbox.y + tbox.height / 2);
    await page.mouse.down();
    for (let k = 1; k <= 10; k++) await page.mouse.move(tbox.x + tbox.width / 2 + (foe.s.x - tbox.x - tbox.width / 2) * k / 10, tbox.y + tbox.height / 2 + (foe.s.y - tbox.y - tbox.height / 2) * k / 10);
    await page.mouse.up();
    await page.locator('#play').click();
    await adv(page, 3);
    for (let k = 0; k < 100 && !(await played()).some(e => e.card === 'tight_mark'); k++) await adv(page, 10);
    const tightPlay = (await played()).find(e => e.card === 'tight_mark');
    assert(tightPlay, '紧逼核心打出');
    const target = await page.evaluate(() => {
      const r = window.game.match().getReplay().commands.filter(c => c.type === 'playCard' && c.targetPlayerId !== undefined);
      return r[r.length - 1].targetPlayerId;
    });
    assert.equal(target, foe.id, '紧逼核心的目标就是落点上的对方球员');
    ok('d 点卡-点场、拖卡、紧逼核心落点', `目标 ${foe.id} 号 id`);
    palChecks.push(await paletteCheck(page));

    // e. 双指缩放（CDP 触摸）+ 全场切换
    await page.locator('#play').click();
    await adv(page, 2);
    // 进球定格/特写期间镜头被拉近，等它结束再测缩放。
    for (let k = 0; k < 200 && await page.evaluate(() => window.game.frozen() || window.game.camera().highlighting); k++) await adv(page, 10);
    await adv(page, 30);
    const cdp = await page.context().newCDPSession(page);
    const mid = await page.evaluate(() => { const v = window.game.camera().view; return { x: Math.round(v.width / 2 - 100), y: Math.round(v.top + (v.height - v.top - v.bottom) / 2) }; });
    const before = await page.evaluate(m => { const c = window.game.camera(); return { zoom: c.zoom, w: c.toWorld(m.x, m.y) }; }, mid);
    const touch = (type, d) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [
      { x: mid.x - d, y: mid.y, id: 1 }, { x: mid.x + d, y: mid.y, id: 2 }] });
    await touch('touchStart', 40);
    for (let d = 45; d <= 100; d += 5) { await touch('touchMove', d); await adv(page, 1); }
    await touch('touchEnd', 0);
    const after = await page.evaluate(([m, w]) => { const c = window.game.camera(); const p = c.toScreen(w.x, w.y); return { zoom: c.zoom, mode: c.mode, err: Math.hypot(p.x - m.x, p.y - m.y) }; }, [mid, before.w]);
    assert(after.zoom > before.zoom * 1.8, `双指放大 ${before.zoom.toFixed(2)} → ${after.zoom.toFixed(2)}`);
    assert(after.err < 1.5, `两指中点下的世界点漂移 ${after.err.toFixed(2)} 像素`);
    assert.equal(after.mode, 'free');
    await page.screenshot({ path: path.join(out, 'game-zoom.png') });
    await page.locator('#cam').click();
    await adv(page, 120);
    const corners = await page.evaluate(() => {
      const c = window.game.camera(), v = c.view;
      return [[-52.5, -34], [52.5, -34], [52.5, 34], [-52.5, 34]].every(([x, y]) => { const p = c.toScreen(x, y); return p.x >= 0 && p.x <= v.width && p.y >= v.top && p.y <= v.height - v.bottom; });
    });
    assert(corners, '全场时四角都在画面里');
    await page.screenshot({ path: path.join(out, 'game-full.png') });
    await page.locator('#cam').click();
    assert.equal((await st(page)).mode, 'follow', '再点回到跟球');
    ok('e 双指缩放与全场', `zoom ${before.zoom.toFixed(2)}→${after.zoom.toFixed(2)}，漂移 ${after.err.toFixed(2)}px`);

    // f. 战术抽屉
    await page.locator('#menu').click();
    assert(await page.locator('#drawer').isVisible(), '抽屉展开');
    geo = await hitSizes(page);
    assert(geo.minW >= 44 && geo.minH >= 44, `抽屉里最小可点 ${geo.minW}x${geo.minH}`);
    await page.locator('select[data-field="pressing"]').selectOption('high');
    await page.locator('#play').click();
    await adv(page, 3);
    const tactic = await page.evaluate(() => window.game.match().getReplay().commands.some(c => c.type === 'tactic' && c.field === 'pressing' && c.value === 'high'));
    assert(tactic, '抽屉里改战术产生命令');
    await page.locator('#menu').click();
    assert(!(await page.locator('#drawer').isVisible()), '抽屉收起');
    ok('f 战术抽屉');

    // 进球定格
    let froze = false;
    for (let k = 0; k < 1500 && !froze; k++) {
      await adv(page, 6);
      const f = await page.evaluate(() => ({ frozen: window.game.frozen(), phase: window.game.match().sim.state.phase }));
      if (f.phase === 'interval') { await page.locator('#play').click(); continue; }
      if (f.phase === 'finished') break;
      if (f.frozen) {
        froze = true;
        const t0 = (await st(page)).tick;
        await adv(page, 30);
        await page.screenshot({ path: path.join(out, 'game-goal.png') });
        assert.equal((await st(page)).tick, t0, '定格时模拟不走');
        const cele = await page.evaluate(() => window.game.match().sim.state.players.filter(p => p.onPitch).length);
        assert(cele > 0);
        await adv(page, 200);
        assert(!(await page.evaluate(() => window.game.frozen())), '定格结束');
        assert((await st(page)).tick > t0, '定格后继续');
        palChecks.push(await paletteCheck(page));
      }
    }
    if (froze) ok('进球定格 2.5 秒，期间模拟不走'); else console.log('（这一段没进球，跳过定格检查）');

    // g. 中场自动暂停 + 踢完全场
    for (let k = 0; k < 3000; k++) {
      const x = await st(page);
      if (x.phase === 'finished' && !(await page.evaluate(() => window.game.frozen()))) break;
      if (x.phase === 'interval' && (await page.locator('#play').textContent()) === '继续') {
        assert(await page.locator('#banner').isVisible(), '中场提示');
        await adv(page, 5);
        assert.equal((await st(page)).tick, x.tick, '中场暂停中不前进');
        await page.screenshot({ path: path.join(out, 'game-halftime.png') });
        await page.locator('#play').click();
        continue;
      }
      await adv(page, 10);
    }
    s = await st(page);
    assert.equal(s.phase, 'finished');
    await adv(page, 2);
    assert(await page.locator('#outro').isVisible(), '终场浮层');
    assert((await page.locator('#final').textContent()).includes(s.score.join('–')), '终场比分');
    await page.screenshot({ path: path.join(out, 'game-final.png') });
    ok('g 中场暂停、踢完全场、终场浮层', s.score.join('–'));
    if (palChecks.length < 3) palChecks.push(await paletteCheck(page));
    for (const p of palChecks) assert.deepEqual(p.bad, [], `缓冲区有调色板外颜色 ${JSON.stringify(p.bad)}`);
    ok('b 缓冲区只有调色板颜色', `${palChecks.length} 次，各 ${palChecks.map(p => p.pixels).join('/')} 像素`);

    // i. 画面不改模拟
    const replay = await page.evaluate(() => window.game.match().getReplay());
    const pageHash = await page.evaluate(() => window.game.hashMatch());
    const node = replayMatch(replay.options, replay.commands);
    while (!node.finished) node.step();
    assert.equal(hashMatch(node), pageHash, '页面与 Node 重放终场哈希一致');
    ok('i 画面不改模拟', `${replay.commands.length} 条玩家命令，哈希 ${pageHash.slice(0, 12)}`);
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    ok('a 单文件、离线、无报错');
    ok('h 可点 ≥ 44、无横向滚动（iPad）');

    // j. 手机横屏
    const phone = await open(browser, { width: 844, height: 390 });
    await adv(phone.page, 2);
    let pg = await hitSizes(phone.page);
    assert(pg.minW >= 44 && pg.minH >= 44, `手机最小可点 ${pg.minW}x${pg.minH}`);
    await toStart(phone.page);
    await phone.page.locator('#start').tap();
    await adv(phone.page, 120);
    pg = await hitSizes(phone.page);
    assert(pg.minW >= 44 && pg.minH >= 44, `手机比赛中最小可点 ${pg.minW}x${pg.minH}`);
    assert.equal(pg.overflow, false, '手机无滚动');
    const share = await phone.page.evaluate(() => { const v = window.game.camera().view; return (v.height - v.top - v.bottom) / v.height; });
    assert(share >= 0.5, `手机画面可见高度 ${(share * 100).toFixed(0)}%`);
    await phone.page.screenshot({ path: path.join(out, 'game-phone.png') });
    assert.deepEqual(phone.errors, []);
    ok('j 手机横屏 844×390', `可见高度 ${(share * 100).toFixed(0)}%`);

    // 8. 性能：dpr 2，比赛进行中连续画 300 帧
    const perf = await open(browser, { width: 1180, height: 820 }, 2);
    await toStart(perf.page);
    await perf.page.locator('#start').tap();
    await adv(perf.page, 60);
    const draw = await perf.page.evaluate(() => {
      window.game.stats.drawMs.length = 0;
      window.advanceGame(300);
      const a = window.game.stats.drawMs.slice().sort((x, y) => x - y);
      return { median: a[a.length >> 1], p95: a[Math.floor(a.length * 0.95)], n: a.length };
    });
    assert(draw.median < 8 && draw.p95 < 16, `绘制 ${JSON.stringify(draw)}`);
    await perf.page.screenshot({ path: path.join(out, 'game-follow.png') });
    ok('8 性能（dpr 2）', `中位数 ${draw.median.toFixed(2)} ms，95 分位 ${draw.p95.toFixed(2)} ms，${draw.n} 帧`);
    console.log(`chromium=${browser.version()}`);
    fs.writeFileSync(path.join(out, 'game-check.txt'), results.join('\n') + `\nchromium=${browser.version()}\n`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
