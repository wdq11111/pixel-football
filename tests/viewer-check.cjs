// 观察器浏览器检查（规格 command-cards-v1.md 验收 14）。
// 运行：npm run build && node --import tsx tests/viewer-check.cjs [dist/viewer.html]
// 需要 playwright（或 playwright-core + 环境变量 VIEWER_CHROMIUM 指向 Chromium）。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('playwright-core')); }

(async () => {
  const filepath = path.resolve(process.argv[2] ?? 'dist/viewer.html');
  const html = fs.readFileSync(filepath, 'utf8');
  assert.equal([...html.matchAll(/<script\b/g)].length, 1, '单个内联脚本');
  assert(!/<script\b[^>]*\bsrc=|<link\b[^>]*\bhref=/i.test(html), '无外部脚本/样式');
  const browser = await chromium.launch({
    executablePath: process.env.VIEWER_CHROMIUM ?? undefined,
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const context = await browser.newContext({
      offline: true, hasTouch: true, viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    const external = [];
    const errors = [];
    page.on('request', r => { if (/^https?:/.test(r.url())) external.push(r.url()); });
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      let callback;
      let now = 1;
      window.requestAnimationFrame = cb => { callback = cb; return 1; };
      window.advanceViewer = (frames, ms = 125) => {
        for (let i = 0; i < frames; i++) {
          const next = callback;
          if (!next) throw new Error('animation callback missing');
          callback = undefined;
          next(now);
          now += ms;
        }
      };
    });
    await page.goto(pathToFileURL(filepath).href);
    await page.waitForFunction(() => document.querySelectorAll('#hand .card').length === 4);
    const adv = n => page.evaluate(k => window.advanceViewer(k), n);
    const st = () => page.evaluate(() => {
      const m = window.viewer.match();
      return { tick: m.tick, phase: m.sim.state.phase, energy: m.state.sides[0].energy,
        hand: m.state.sides[0].hand, events: m.state.events, ready: m.state.sides[0].instructionReady };
    });
    await adv(1);

    // 触控尺寸 & 无横向滚动
    const geo = await page.evaluate(() => {
      const els = [...document.querySelectorAll('button, select, input')].filter(el => el.getClientRects().length);
      const rects = els.map(el => el.getBoundingClientRect());
      return { minW: Math.min(...rects.map(r => r.width)), minH: Math.min(...rects.map(r => r.height)),
        overflow: document.documentElement.scrollWidth > innerWidth,
        imgs: [...document.querySelectorAll('#hand img')].every(i => i.complete && i.naturalWidth === 128) };
    });
    assert(geo.minW >= 44 && geo.minH >= 44, `最小可点 ${geo.minW}x${geo.minH}`);
    assert.equal(geo.overflow, false);
    assert(geo.imgs, '手牌插图已加载（128px 像素图）');
    assert.equal(await page.locator('#energy-text').textContent(), '4.0 / 10');

    // 能量不足的卡变灰
    const poorOk = await page.evaluate(() => {
      const m = window.viewer.match();
      return [...document.querySelectorAll('#hand .card')].every(el =>
        el.classList.contains('poor') === (m.state.sides[0].energy < Number(el.querySelector('.cost').textContent) * 200));
    });
    assert(poorOk, '能量不足的卡显示禁用');

    const canvasPoint = (x, y) => page.evaluate(([x, y]) => {
      const c = document.querySelector('canvas');
      const r = c.getBoundingClientRect();
      const s = Math.min(c.clientWidth / 115, c.clientHeight / 77);
      return { x: r.left + c.clientLeft + c.clientWidth / 2 + x * s, y: r.top + c.clientTop + c.clientHeight / 2 + y * s };
    }, [x, y]);
    const affordable = async () => (await page.evaluate(() => {
      const m = window.viewer.match();
      const side = m.state.sides[0];
      return side.hand.findIndex((id, i) => m.canPlay(0, i).ok);
    }));

    // 开始播放一会儿再暂停
    await page.locator('[data-speed="4"]').click();
    await page.locator('#play').click();
    await adv(20);
    await page.locator('#play').click();

    // 1) 点卡 → 点球场
    let i = await affordable();
    assert(i >= 0, '有能打的卡');
    await page.locator('#hand .card').nth(i).tap();
    const mid = await canvasPoint(0, -20);
    await page.touchscreen.tap(mid.x, mid.y);
    await page.locator('#play').click();
    await adv(3);
    let s = await st();
    assert.equal(s.events.filter(e => e.type === 'card_played' && e.team === 0).length, 1, '点卡-点场出牌');

    // 2) 拖卡到球场
    for (let k = 0; k < 200 && (await affordable()) < 0; k++) await adv(5);
    i = await affordable();
    assert(i >= 0);
    await page.locator('#play').click(); // 暂停后拖
    const box = await page.locator('#hand .card').nth(i).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    for (let k = 1; k <= 8; k++) await page.mouse.move(box.x + box.width / 2 + (mid.x - box.x) * k / 8, box.y + (mid.y - box.y) * k / 8);
    await page.mouse.up();
    await page.locator('#play').click();
    await adv(3);
    s = await st();
    assert.equal(s.events.filter(e => e.type === 'card_played' && e.team === 0).length, 2, '拖卡出牌');

    // 3) 指令轮盘 + 冷却
    await page.locator('#play').click();
    const pid = 6;
    const pos = await page.evaluate(id => { const p = window.viewer.match().sim.state.players[id]; return [p.x, p.y]; }, pid);
    const pt = await canvasPoint(pos[0], pos[1]);
    await page.touchscreen.tap(pt.x, pt.y);
    assert.equal(await page.evaluate(() => document.querySelector('#wheel').hidden), false, '点我方球员弹出轮盘');
    const tapped = await page.evaluate(() => document.querySelector('#wheel .hint').textContent);
    await page.waitForTimeout(400);
    await page.locator('#wheel button[data-kind="forward_run"]').click();
    await page.locator('#play').click();
    await adv(2);
    s = await st();
    const instructedId = Object.keys(s.ready).map(Number)[0];
    assert(instructedId !== undefined, '指令已执行');
    await page.locator('#play').click();
    const p2 = await page.evaluate(id => { const p = window.viewer.match().sim.state.players[id]; return [p.x, p.y]; }, instructedId);
    const pt2 = await canvasPoint(p2[0], p2[1]);
    await page.touchscreen.tap(pt2.x, pt2.y);
    const fr = page.locator('#wheel button[data-kind="forward_run"]');
    assert(await fr.isDisabled(), '冷却中按钮禁用');
    assert.match(await fr.textContent(), /秒/);
    await page.touchscreen.tap(5, 5); // 空白处
    await page.locator('#play').click();

    // 4) 中场自动暂停
    for (let k = 0; k < 400 && (await st()).phase !== 'interval'; k++) await adv(10);
    s = await st();
    assert.equal(s.phase, 'interval', '中场暂停在休息阶段');
    assert.equal(await page.locator('#play').textContent(), '继续');
    assert(await page.locator('#banner').isVisible());
    await adv(5);
    assert.equal((await st()).tick, s.tick, '暂停中不前进');
    await page.screenshot({ path: path.resolve('reports/step2/viewer-halftime.png') });
    await page.locator('#play').click();
    for (let k = 0; k < 600 && !(await page.locator('#play').isDisabled()); k++) await adv(10);
    assert.equal(await page.locator('#phase').textContent(), '全场结束');
    await page.screenshot({ path: path.resolve('reports/step2/viewer.png') });
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    s = await st();
    console.log(`chromium=${browser.version()} offline=true requests=${external.length} errors=${errors.length} minHit=${geo.minW.toFixed(0)}x${geo.minH.toFixed(0)}`);
    console.log(`cardTap=ok cardDrag=ok wheel=${tapped} cooldown=ok halftimePause=ok final=${await page.locator('#score').textContent()} playerCards=${s.events.filter(e => e.type === 'card_played' && e.team === 0).length} aiCards=${s.events.filter(e => e.type === 'card_played' && e.team === 1).length}`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
