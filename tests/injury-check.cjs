// 第 8 步浏览器检查（规格 injury-penalty-v1.md 验收 8）：点球横幅、伤员提示与一键换人、红十字、页面与 Node 重放一致。
// 运行：npm run step8-check（= npm run build && node --import tsx tests/injury-check.cjs [dist/game.html]）
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { replayMatch, hashMatch } = require('../src/sim/match.ts');

const out = path.resolve('reports/step8');
fs.mkdirSync(out, { recursive: true });
const filepath = path.resolve(process.argv[2] ?? 'dist/game.html');
const results = [];
const ok = (name, detail = '') => { const t = `✓ ${name}${detail ? '：' + detail : ''}`; results.push(t); console.log(t); };

async function open(browser, viewport) {
  const context = await browser.newContext({ offline: true, hasTouch: true, viewport });
  const page = await context.newPage();
  const errors = [];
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
  return { page, errors, context };
}
const adv = (page, n) => page.evaluate(k => window.advanceGame(k), n);
async function toFriendly(page) {
  await page.locator('#menu-friendly').click();
  if (await page.locator('#step-club').isVisible()) await page.locator('[data-club="arsenal"]').first().tap();
  if (await page.locator('#step-lineup').isVisible()) await page.locator('#lineup-next').tap();
}

/** 用页面的比赛设置在 Node 里找一个种子：上半场先有点球、之后我方有人受伤（换人会改变后面的比赛，所以点球要在前）。 */
function findSeed(options) {
  for (let seed = 1; seed < 3000; seed++) {
    const m = replayMatch({ ...options, seed }, []);
    const s = m.sim.state;
    let pen = -1, hurt = -1;
    while (m.step() && s.tick < 3300) {
      for (const e of s.events.slice(-3)) {
        if (e.type === 'penalty' && pen < 0) pen = e.tick;
        if (e.type === 'injury' && e.team === 0 && hurt < 0 && pen >= 0) hurt = e.tick;
      }
      if (pen >= 0 && hurt >= 0) return { seed, pen, hurt };
    }
  }
  throw new Error('没找到合适的种子');
}

(async () => {
  const browser = await chromium.launch(process.env.VIEWER_CHROMIUM ? { executablePath: process.env.VIEWER_CHROMIUM } : {});
  try {
    for (const viewport of [{ width: 1180, height: 820 }, { width: 844, height: 390 }]) {
      const { page, errors } = await open(browser, viewport);
      await toFriendly(page);
      const options = await page.evaluate(() => window.game.match().getReplay().options);
      assert.deepEqual(options.rules, { penalties: true, injuries: true, motion: true }, '友谊赛开点球、伤病和跑位 v1.3');
      const found = findSeed(options);
      await page.evaluate(s => { const el = document.getElementById('seed'); el.value = String(s); el.dispatchEvent(new Event('change')); }, found.seed);
      // 改种子后重开：回到选对手页点开始
      await page.evaluate(() => document.getElementById('reset').click());
      if (await page.locator('#step-club').isVisible()) await page.locator('[data-club="arsenal"]').first().tap();
      if (await page.locator('#step-lineup').isVisible()) await page.locator('#lineup-next').tap();
      await page.locator('#start').tap();
      assert.equal(await page.evaluate(() => window.game.match().options.seed), found.seed);
      await page.evaluate(() => document.querySelector('[data-speed="4"]').click());
      const tick = () => page.evaluate(() => window.game.match().tick);
      // a. 点球横幅
      let sawPen = false, sawHurt = false, penText = '', hurtText = '';
      for (let i = 0; i < 2000 && !(sawPen && sawHurt); i++) {
        await adv(page, 2);
        if (!sawPen && await page.locator('#goal-banner').isVisible()) {
          const t = await page.locator('#goal-banner').textContent();
          if (t.startsWith('点球！')) {
            sawPen = true; penText = t;
            await page.screenshot({ path: path.join(out, `penalty-${viewport.width}.png`) });
            const cam = await page.evaluate(() => window.game.camera().highlighting);
            assert(cam, '点球时镜头拉近');
          }
        }
        if (!sawHurt && await page.locator('#injury').isVisible()) {
          sawHurt = true;
          hurtText = await page.locator('#injury-text').textContent();
          const subText = await page.locator('#injury-sub').textContent();
          assert(subText.startsWith('换上'), subText);
          const before = await page.evaluate(() => {
            const s = window.game.match().sim.state;
            const p = s.players.find(q => q.team === 0 && q.onPitch && q.injured);
            return p && { id: p.id, subs: window.game.match().state.sides[0].subsUsed };
          });
          assert(before, '我方场上有伤员');
          const box = await page.locator('#injury-sub').boundingBox();
          assert(box.height >= 44 && box.width >= 44, '换人按钮 ≥ 44');
          await page.screenshot({ path: path.join(out, `injury-${viewport.width}.png`) });
          await page.locator('#injury-sub').tap();
          await adv(page, 4);
          const after = await page.evaluate(id => ({ on: window.game.match().sim.state.players[id].onPitch, subs: window.game.match().state.sides[0].subsUsed }), before.id);
          assert.equal(after.on, false, '伤员被换下');
          assert.equal(after.subs, before.subs + 1);
          assert(!(await page.locator('#injury').isVisible()), '提示收起');
        }
      }
      assert(sawPen, `${found.seed} 号种子没看到点球横幅（Node 在 tick ${found.pen}）`);
      assert(sawHurt, `${found.seed} 号种子没看到伤病提示（Node 在 tick ${found.hurt}）`);
      ok(`a ${viewport.width}×${viewport.height} 点球横幅 + 镜头拉近`, penText);
      ok(`b ${viewport.width}×${viewport.height} 伤病提示 + 一键换人`, hurtText);
      // c. 日志
      const log = await page.locator('#log').textContent();
      assert(log.includes('点球') && log.includes('受伤'), '事件记录有点球和受伤');
      ok('c 事件记录写点球、受伤');
      // d. 重放一致
      await page.evaluate(() => window.game.finishNow());
      const replay = await page.evaluate(() => window.game.match().getReplay());
      const pageHash = await page.evaluate(() => window.game.hashMatch());
      const node = replayMatch(replay.options, replay.commands);
      while (!node.finished) node.step();
      assert.equal(hashMatch(node), pageHash);
      ok('d 页面与 Node 重放终场哈希一致', `种子 ${found.seed}，${replay.commands.length} 条命令`);
      assert.deepEqual(errors, []);
      await page.context().close();
    }
    fs.writeFileSync(path.join(out, 'injury-check.txt'), results.join('\n') + '\n');
    console.log('全部通过');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
