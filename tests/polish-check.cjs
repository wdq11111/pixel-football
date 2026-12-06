// 第 7 步浏览器检查（规格 polish-v1.md 验收 5 音效、验收 6 界面动效）。
// 运行：npm run polish-check（= npm run build && node --import tsx tests/polish-check.cjs [dist/game.html]）
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const out = path.resolve('reports/step7');
fs.mkdirSync(out, { recursive: true });
const filepath = path.resolve(process.argv[2] ?? 'dist/game.html');
const results = [];
const ok = (name, detail = '') => { const t = `✓ ${name}${detail ? '：' + detail : ''}`; results.push(t); console.log(t); };

async function open(browser, { viewport = { width: 1180, height: 820 }, reduced = false, dpr = 1, storage = null } = {}) {
  const context = await browser.newContext({ offline: true, hasTouch: true, viewport, deviceScaleFactor: dpr,
    reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(([st]) => {
    if (st && !sessionStorage.getItem('pf-init')) {
      sessionStorage.setItem('pf-init', '1');
      for (const [k, v] of Object.entries(st)) localStorage.setItem(k, v);
    }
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
  }, [storage]);
  await page.goto(pathToFileURL(filepath).href);
  await page.waitForFunction(() => window.game);
  return { page, errors, context };
}
const adv = (page, n, ms) => page.evaluate(([k, t]) => window.advanceGame(k, t), [n, ms ?? 1000 / 60]);
const soundLog = page => page.evaluate(() => window.game.sfx.log.map(e => e.name));
async function toFriendly(page) {
  await page.locator('#menu-friendly').click();
  if (await page.locator('#step-club').isVisible()) await page.locator('[data-club="arsenal"]').first().tap();
  if (await page.locator('#step-lineup').isVisible()) await page.locator('#lineup-next').tap();
  await page.locator('#start').tap();
}

async function soundChecks(browser) {
  const { page, errors } = await open(browser);
  // a. 离线渲染每种声音
  const names = Object.keys(await page.evaluate(() => window.game.soundDuration));
  const lines = [];
  for (const name of names) {
    const r = await page.evaluate(n => window.game.renderSound(n, n === 'whistle_long' ? { count: 3 } : {}), name);
    const want = await page.evaluate(n => window.game.soundDuration[n], name);
    assert(r.rms > 0.005, `${name} 无声 rms=${r.rms}`);
    assert(r.peak <= 1, `${name} 削波 peak=${r.peak}`);
    assert(r.length >= want * 0.7 && r.length <= want * 1.3, `${name} 时长 ${r.length.toFixed(3)} 对 ${want}`);
    lines.push(`${name} ${r.length.toFixed(2)}s rms ${r.rms.toFixed(3)} 峰 ${r.peak.toFixed(2)}`);
  }
  ok('5a 每种声音离线渲染有声、不削波、时长对', lines.join('；'));

  // b. 比赛里事件 → 声音日志
  await toFriendly(page);
  await page.locator('[data-speed="4"]').click();
  await adv(page, 30);
  let log = await soundLog(page);
  assert(log.includes('whistle'), '开球哨');
  assert(log.includes('ambient'), '氛围声开始');
  assert(await page.evaluate(() => window.game.sfx.ambientOn), '氛围声在播');
  // 出牌
  await page.evaluate(() => {
    const m = window.game.match();
    m.state.sides[0].energy = 2000;
  });
  const i = await page.evaluate(() => { const m = window.game.match(); return m.state.sides[0].hand.findIndex((id, k) => m.canPlay(0, k).ok && id !== 'tight_mark'); });
  await page.locator('#hand .card').nth(i).tap();
  const v = await page.evaluate(() => { const c = window.game.camera().view; return { x: c.width / 2, y: c.top + 40 }; });
  await page.touchscreen.tap(v.x, v.y);
  for (let k = 0; k < 100 && !(await soundLog(page)).includes('card'); k++) await adv(page, 5);
  // 跑到出现进球、扑救、半场
  const need = ['kick', 'goal', 'save', 'whistle_long', 'card'];
  for (let k = 0; k < 600; k++) {
    log = await soundLog(page);
    if (need.every(n => log.includes(n))) break;
    if (await page.locator('#banner').isVisible()) await page.locator('#play').click(); // 中场休息后继续
    await adv(page, 30);
  }
  log = await soundLog(page);
  for (const n of need) assert(log.includes(n), `声音日志缺 ${n}：${[...new Set(log)].join(',')}`);
  // 同 tick 只记一次出脚：同一个 performance.now 毫秒内 kick 不重复
  const dup = await page.evaluate(() => {
    const k = window.game.sfx.log.filter(e => e.name === 'kick').map(e => e.at);
    return k.some((t, j) => j && t - k[j - 1] < 30);
  });
  assert.equal(dup, false, '出脚 30 毫秒内不重复');
  const counts = {};
  for (const n of log) counts[n] = (counts[n] ?? 0) + 1;
  ok('5b 比赛事件按表格出声', Object.entries(counts).map(([k, c]) => `${k}×${c}`).join(' '));

  // c. 关掉声音：日志不再增加，氛围声停；刷新后仍是关
  await page.locator('#drawer-toggle').click().catch(() => {});
  await page.evaluate(() => document.getElementById('sound-toggle').click());
  const before = (await soundLog(page)).length;
  await adv(page, 300);
  assert.equal((await soundLog(page)).length, before, '关声音后日志不增加');
  assert.equal(await page.evaluate(() => window.game.sfx.ambientOn), false, '氛围声停止');
  await page.reload();
  await page.waitForFunction(() => window.game);
  assert.equal(await page.evaluate(() => window.game.sfx.enabled), false, '刷新后仍是关');
  assert.match(await page.locator('#menu-sound').textContent(), /关/);
  ok('5c 关声音后不出声、氛围声停、刷新后仍是关');

  // d. 打开声音 → 进比赛氛围声在播 → 回主菜单停
  await page.locator('#menu-sound').click();
  assert.equal(await page.evaluate(() => window.game.sfx.enabled), true);
  await toFriendly(page);
  await adv(page, 30);
  assert(await page.evaluate(() => window.game.sfx.ambientOn), '比赛中氛围声');
  await page.evaluate(() => window.game.finishNow());
  await adv(page, 5);
  assert.equal(await page.evaluate(() => window.game.sfx.ambientOn), false, '终场浮层时氛围声停');
  ok('5d 比赛中氛围声在播，终场/菜单停止');
  assert.deepEqual(errors, [], '无报错');
  await page.context().close();
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] });
  const only = process.env.ONLY;
  try {
    if (!only || only === 'sound') await soundChecks(browser);
    if ((!only || only === 'motion') && typeof motionChecks === 'function') await motionChecks(browser);
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(out, 'polish-check.txt'), `# 第 7 步浏览器检查（${new Date().toISOString().slice(0, 10)}）\n\n${results.join('\n')}\n`);
})().catch(e => { console.error(e); process.exit(1); });
