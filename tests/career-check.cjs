// 俱乐部经营浏览器检查（规格 career-v1.md 验收 11）。
// 运行：npm run career-check（= npm run build && node --import tsx tests/career-check.cjs [dist/game.html]）
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const out = path.resolve('reports/step6');
fs.mkdirSync(out, { recursive: true });
const filepath = path.resolve(process.argv[2] ?? 'dist/game.html');
const results = [];
const ok = (name, detail = '') => { const line = `✓ ${name}${detail ? '：' + detail : ''}`; results.push(line); console.log(line); };

async function open(context) {
  const page = await context.newPage();
  const errors = [], external = [];
  page.on('request', r => { if (/^https?:/.test(r.url())) external.push(r.url()); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    let callback, now = 1;
    window.requestAnimationFrame = cb => { callback = cb; return 1; };
    window.advanceGame = (frames, ms = 1000 / 60) => {
      for (let i = 0; i < frames; i++) { const next = callback; callback = undefined; now += ms; if (next) next(now); }
    };
  });
  await page.goto(pathToFileURL(filepath).href);
  await page.waitForFunction(() => window.game);
  return { page, errors, external };
}
const career = page => page.evaluate(() => JSON.parse(JSON.stringify(window.game.seasonUI().career())));
async function sizesOk(page, where) {
  // 第 7 步：等有限时长的动效（弹窗缩放等）结束再量尺寸。
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter(a => a.playState === 'running' && a.effect && a.effect.getComputedTiming().endTime !== Infinity)
    .map(a => a.finished.catch(() => {}))));
  const g = await page.evaluate(() => {
    const els = [...document.querySelectorAll('button, select, input')].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
      && !el.closest('.pcard') && !el.closest('.card') && !el.closest('.tactic-row'));
    const rects = els.map(el => el.getBoundingClientRect()).filter(r => r.width && r.height);
    return { n: rects.length, minW: Math.min(...rects.map(r => r.width)), minH: Math.min(...rects.map(r => r.height)),
      overflow: document.documentElement.scrollWidth > innerWidth };
  });
  assert(g.minW >= 44 && g.minH >= 44, `${where} 最小可点 ${g.minW}x${g.minH}`);
  assert.equal(g.overflow, false, `${where} 横向滚动`);
}
const dialogTitle = page => page.evaluate(() => document.querySelector('#season-dialog[open]') ? document.getElementById('season-dialog-title').textContent : '');
async function waitDialog(page) { await page.waitForSelector('#season-dialog[open]', { timeout: 30000 }); return dialogTitle(page); }
async function confirmDialog(page) { await page.locator('#season-dialog-actions button').last().click(); }
/** 处理掉弹出的三选一（折现）和事件卡（第一个能点的选项）。 */
async function clearPopups(page) {
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(50);
    const t = await dialogTitle(page);
    if (t.includes('三选一')) await page.locator('#reward-skip').click();
    else if (t === '事件卡') await page.locator('#season-dialog-actions button:not([disabled])').first().click();
    else if (t.includes('比分')) await confirmDialog(page);
    else break;
  }
  for (const id of ['#hub-reward', '#hub-event']) if (await page.locator(id).count()) { await page.locator(id).click(); await clearPopups(page); }
  if (await page.locator('#hub-autofix').count()) await page.locator('#hub-autofix').click();
}
async function tabs(page, where, shots) {
  for (const t of ['table', 'fixtures', 'ko', 'team', 'market', 'packs']) {
    await page.locator(`#hub-tabs [data-tab="${t}"]`).click();
    await sizesOk(page, `${where} ${t} 分页`);
    if (shots) await page.screenshot({ path: path.join(out, `${shots}-${t}.png`) });
  }
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const context = await browser.newContext({ offline: true, hasTouch: true, viewport: { width: 1180, height: 820 }, acceptDownloads: true });
    let { page, errors, external } = await open(context);

    // a. 新经营 → 阿森纳 + 普通 → 抽签 → 主页经费
    assert(await page.locator('#step-menu').isVisible());
    assert.equal((await page.locator('#menu-new').textContent()).trim(), '新经营');
    await sizesOk(page, '主菜单 iPad');
    await page.screenshot({ path: path.join(out, 'menu.png') });
    await page.locator('#menu-new').click();
    await page.locator('#new-grid [data-club="arsenal"]').click();
    await page.locator('#new-level').selectOption('normal');
    await page.locator('#new-start').click();
    await page.locator('#draw-skip').click();
    await page.locator('#draw-go').click();
    let c = await career(page);
    assert.equal(c.money, 13860);
    // 第 7 步：经费数字会滚动 600 毫秒，等它停下。
    await page.waitForFunction(() => document.getElementById('hub-money').textContent === '经费 1.39 亿', null, { timeout: 3000, polling: 100 });
    assert.equal(c.season.level, 'normal');
    await clearPopups(page);
    await tabs(page, 'iPad', 'hub');
    ok('a 新经营：阿森纳 + 普通，主页经费 13,860 万（显示 1.39 亿），6 个分页可点 ≥ 44、无横向滚动');

    // b. 夏窗买入、卖出
    await page.locator('#hub-tabs [data-tab="market"]').click();
    await page.locator('[data-filter="tier"]').selectOption('3');
    const target = await page.locator('[data-buy]:not([disabled])').first().getAttribute('data-buy');
    const money0 = (await career(page)).money;
    await page.locator(`[data-buy="${target}"]`).click();
    await waitDialog(page); await confirmDialog(page);
    c = await career(page);
    const price = money0 - c.money;
    assert(price > 0, '买入扣钱');
    assert.equal(c.owners[target], 'arsenal');
    await page.locator('#hub-tabs [data-tab="team"]').click();
    assert.equal(await page.locator(`.squad-table tr[data-id="${target}"]`).count(), 1, '球队页出现新球员');
    const seller = await page.locator('[data-sell]:not([disabled])').last().getAttribute('data-sell');
    const money1 = c.money;
    await page.locator(`[data-sell="${seller}"]`).click();
    await waitDialog(page); await confirmDialog(page);
    c = await career(page);
    assert(c.money > money1, '卖出加钱');
    assert.equal(await page.locator(`.squad-table tr[data-id="${seller}"]`).count(), 0);
    ok('b 夏窗买入（经费减少、球队页出现）、卖出（经费增加、离队）', `买 ${target} ${price} 万，卖 ${seller} ${c.money - money1} 万`);

    // c. 开标准卡包；卡组只用拥有的卡
    await page.locator('#hub-tabs [data-tab="packs"]').click();
    const before = await career(page);
    await page.locator('[data-buy-pack="standard"]').click();
    assert.match(await waitDialog(page), /标准卡包/);
    assert.equal(await page.locator('.pack-slot').count(), 2);
    await page.waitForTimeout(1800);
    await sizesOk(page, '开包弹窗 iPad');
    await page.screenshot({ path: path.join(out, 'pack.png') });
    await confirmDialog(page);
    c = await career(page);
    const converted = c.finance.filter(f => f.kind === 'convert').reduce((a, f) => a + f.amount, 0)
      - before.finance.filter(f => f.kind === 'convert').reduce((a, f) => a + f.amount, 0);
    assert.equal(c.money, before.money - 600 + converted);
    const gained = (c.tactics.length - before.tactics.length) + (Object.keys(c.players).length - Object.keys(before.players).length);
    assert(gained + (converted > 0 ? 1 : 0) >= 1, '收藏或名单有变化');
    await page.locator('#hub-deck').click();
    const locked = await page.locator('#deck-grid .card.locked').count();
    assert.equal(locked, 24 - c.tactics.length);
    await page.screenshot({ path: path.join(out, 'deck.png') });
    await page.locator('#deck-close').click();
    ok('c 标准卡包：2 张卡、经费 −600 万（含折现）、收藏/名单变化；赛季卡组未拥有的卡锁定', `锁定 ${locked} 张`);

    // d. 踢第 1 轮 → 赛后报告 → 三选一；强制二选一事件
    await page.locator('#hub-play').click();
    await page.evaluate(() => window.advanceGame(2));
    await page.locator('#prematch-start').click();
    await page.evaluate(() => window.game.finishNow());
    const result = await page.evaluate(() => window.game.seasonResult());
    assert(result.detail && result.detail.side >= 0, '比赛结果带明细');
    await page.locator('#season-continue').click();
    assert.match(await waitDialog(page), /比分/);
    const report = await page.locator('#match-report').count();
    await page.screenshot({ path: path.join(out, 'round.png') });
    await confirmDialog(page);
    c = await career(page);
    const fx = c.season.fixtures.find(f => f.round === 1 && (f.home === 'arsenal' || f.away === 'arsenal'));
    const side = fx.home === 'arsenal' ? 0 : 1;
    const won = fx.result.score[side] > fx.result.score[1 - side];
    let rewardNote = '没赢，无奖励';
    if (won) {
      assert.match(await waitDialog(page), /三选一/);
      assert.equal(await page.locator('.reward-slot').count(), 3);
      await sizesOk(page, '三选一 iPad');
      await page.screenshot({ path: path.join(out, 'reward.png') });
      const prize = c.pending.reward[0];
      await page.locator('.reward-slot').first().click();
      await page.locator('#reward-pick').click();
      const c2 = await career(page);
      if (prize.type === 'tactic') assert(c2.tactics.includes(prize.id));
      else assert(c2.owners[prize.id] === 'arsenal' || c2.money > c.money);
      rewardNote = `选了 ${prize.type === 'tactic' ? '战术卡' : '球员'} ${prize.id}`;
    }
    await clearPopups(page);
    await page.evaluate(() => window.game.seasonUI().forceEvent(45, window.game.seasonUI().career().lineup.starters[4]));
    await page.locator('#hub-event').click();
    assert.equal(await dialogTitle(page), '事件卡');
    await sizesOk(page, '事件卡 iPad');
    await page.screenshot({ path: path.join(out, 'event.png') });
    const m2 = (await career(page)).money;
    await page.locator('[data-choice="1"]').click();
    c = await career(page);
    assert.equal(c.money, m2 - 200);
    assert.equal(c.pending.event, undefined);
    ok('d 第 1 轮：结果带明细、本轮比分（赛后报告 ' + (report ? '有' : '无') + '）、赢球三选一生效、事件卡二选一生效', `${fx.result.score.join('–')}，${rewardNote}，开会调解 −200 万`);

    // e. 伤病球员锁在看台，阵容含他时不能开赛，一键修正
    await clearPopups(page);
    const hurt = c.lineup.starters[3];
    await page.evaluate(id => { window.game.seasonUI().injure(id, 2); window.game.seasonUI().render(); }, hurt);
    assert(await page.locator('#hub-play').isDisabled(), '阵容含伤病球员时不能开赛');
    assert.match(await page.locator('#hub-blockers').textContent(), /受伤/);
    await page.locator('#hub-lineup').click();
    assert(await page.locator('#lineup-next').isDisabled(), '组阵页「完成」禁用');
    await page.locator('#lineup-auto').click();
    assert.equal(await page.locator(`#reserve-row .pcard[data-id="${hurt}"].locked`).count(), 1, '伤病球员锁在看台');
    await page.screenshot({ path: path.join(out, 'lineup.png') });
    await page.locator('#lineup-next').click();
    assert(!(await page.locator('#hub-play').isDisabled()), '修正后能开赛');
    ok('e 伤病：主页阻塞提示、开赛禁用；组阵页自动选阵（避开伤停）后伤病球员锁在看台、可以开赛');

    // f. 刷新 → 继续经营
    c = await career(page);
    await page.close();
    ({ page, errors, external } = await open(context));
    assert(await page.locator('#menu-continue').isVisible());
    assert.match(await page.locator('#menu-continue-sub').textContent(), /第 1 季/);
    await page.locator('#menu-continue').click();
    await clearPopups(page);
    const c3 = await career(page);
    assert.equal(c3.money, c.money);
    assert.deepEqual(Object.keys(c3.players).sort(), Object.keys(c.players).sort());
    assert.deepEqual(c3.tactics, c.tactics);
    ok('f 刷新后「继续经营」：经费、名单、收藏不变');

    // g. 导出 → 清空 → 导入；坏文件
    await page.locator('#hub-menu').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#menu-export').click()]);
    const file = path.join(os.tmpdir(), download.suggestedFilename());
    await download.saveAs(file);
    const exported = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(exported.game, 'pixel-football');
    assert.match(download.suggestedFilename(), /^pixel-football-arsenal-s1\.json$/);
    await page.evaluate(() => localStorage.clear());
    await page.close();
    ({ page, errors, external } = await open(context));
    assert(!(await page.locator('#menu-continue').isVisible()), '清空后没有存档');
    await page.setInputFiles('#menu-file', file);
    await page.waitForSelector('#step-hub:not([hidden])');
    await clearPopups(page);
    const c4 = await career(page);
    assert.deepEqual(c4, exported.career);
    const bad = path.join(os.tmpdir(), 'bad-save.json');
    fs.writeFileSync(bad, JSON.stringify({ game: 'pixel-football', kind: 'career', version: 1, career: { version: 1 } }));
    await page.locator('#hub-menu').click();
    await page.setInputFiles('#menu-file', bad);
    assert.equal(await waitDialog(page), '导入失败');
    await confirmDialog(page);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('pf-career'))), exported.career);
    ok('g 导出 JSON → 清空 → 导入回到同一进度；坏文件提示无效、本地不变', download.suggestedFilename());

    // 下一季：跑完赛季 → 结束页「下一季」
    await page.locator('#menu-continue').click();
    await clearPopups(page);
    await page.evaluate(() => window.game.seasonUI().simulateToEnd());
    assert(await page.locator('#step-end').isVisible());
    await sizesOk(page, '结束页 iPad');
    await page.screenshot({ path: path.join(out, 'end.png') });
    const cEnd = await career(page);
    await page.locator('#end-next').click();
    // 第 9 步：先弹「退役与青训」，确认后进抽签。
    assert((await waitDialog(page)).includes('退役与青训'));
    await confirmDialog(page);
    const cNext = await career(page);
    assert.equal(cNext.seasonNo, 2);
    assert.equal(cNext.history.length, 1);
    assert(await page.locator('#step-draw').isVisible());
    assert.equal(cNext.money, cEnd.money + 1860 + 6000);
    ok('下一季：历届成绩 +1、经费按规格增加、重新抽签', `第 1 季 ${cNext.history[0].outcome}`);
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    await context.close();

    // h. 手机横屏
    const phone = await browser.newContext({ offline: true, hasTouch: true, viewport: { width: 844, height: 390 } });
    ({ page, errors, external } = await open(phone));
    await sizesOk(page, '主菜单 手机');
    await page.screenshot({ path: path.join(out, 'phone-menu.png') });
    await page.evaluate(() => window.game.seasonUI().newSeason(2026, 'napoli', 'normal'));
    await page.locator('#draw-go').click();
    await clearPopups(page);
    await tabs(page, '手机', 'phone');
    await page.locator('#hub-tabs [data-tab="packs"]').click();
    await page.locator('[data-buy-pack="standard"]').click();
    await waitDialog(page);
    await page.waitForTimeout(1800);
    await sizesOk(page, '开包弹窗 手机');
    await page.screenshot({ path: path.join(out, 'phone-pack.png') });
    await confirmDialog(page);
    await page.evaluate(() => window.game.seasonUI().forceEvent(60));
    await page.locator('#hub-event').click();
    await sizesOk(page, '事件卡 手机');
    await page.screenshot({ path: path.join(out, 'phone-event.png') });
    await page.locator('[data-choice="1"]').click();
    await page.evaluate(() => { const ui = window.game.seasonUI(); const c = ui.career(); c.pending.reward = [{ type: 'player', id: 'real-5' }, { type: 'tactic', id: c.tactics.includes('back_three') ? 'overlap' : 'back_three' }, { type: 'player', id: 'lens-1' }]; ui.save(); ui.render(); });
    await page.locator('#hub-reward').click();
    await sizesOk(page, '三选一 手机');
    await page.screenshot({ path: path.join(out, 'phone-reward.png') });
    await page.locator('#reward-skip').click();
    await page.locator('#hub-lineup').click();
    await sizesOk(page, '组阵 手机');
    await page.screenshot({ path: path.join(out, 'phone-lineup.png') });
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    ok('h 两种屏幕：主菜单、6 个分页、开包/事件卡/三选一弹窗、组阵页可点 ≥ 44、无横向滚动；无报错、无外部请求');
    await phone.close();
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(out, 'career-check.txt'), `# 第 6 步浏览器检查（npm run career-check）\n\n${results.join('\n')}\n`);
})().catch(e => { console.error(e); process.exit(1); });
