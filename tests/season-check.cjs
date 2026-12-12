// 欧冠赛季浏览器检查（规格 season-v1.md 验收 9）。
// 运行：npm run season-check（= npm run build && node --import tsx tests/season-check.cjs [dist/game.html]）
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { clubById, defaultLineup } = require('../src/data/index.ts');
const { teamSetup } = require('../src/sim/roster.ts');
const { aiLineup, seasonClubs } = require('../src/sim/campaign.ts');
const { leagueDraw, fixtureSeed, currentRound, playerSetups, withHome } = require('../src/sim/season.ts');
const { careerTeam } = require('../src/sim/career.ts');

const out = path.resolve('reports/step5');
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
const season = page => page.evaluate(() => JSON.parse(JSON.stringify(window.game.seasonUI().season())));
async function hitSizes(page) {
  return page.evaluate(() => {
    const els = [...document.querySelectorAll('button, select, input')].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    const rects = els.map(el => el.getBoundingClientRect()).filter(r => r.width && r.height);
    return { n: rects.length, minW: Math.min(...rects.map(r => r.width)), minH: Math.min(...rects.map(r => r.height)),
      overflow: document.documentElement.scrollWidth > innerWidth };
  });
}
const sizesOk = async (page, where) => {
  const g = await hitSizes(page);
  assert(g.minW >= 43.99 && g.minH >= 43.99, `${where} 最小可点 ${g.minW}x${g.minH}`);
  assert.equal(g.overflow, false, `${where} 横向滚动`);
  return g;
};
/** 等「本轮比分」弹窗出现并关掉；返回弹窗里的信息。 */
async function closeRound(page) {
  await page.waitForSelector('#season-dialog[open]', { timeout: 30000 });
  const info = await page.evaluate(() => ({
    title: document.getElementById('season-dialog-title').textContent,
    rows: document.querySelectorAll('#season-dialog .rr').length,
    me: document.querySelector('#season-dialog .rr.me')?.textContent ?? '',
    stage: document.querySelector('#season-dialog .stage-msg')?.textContent ?? '',
  }));
  await page.locator('#season-dialog-actions button').last().click();
  await clearPopups(page);
  return info;
}
/** 第 6 步起：本轮比分后可能弹出三选一和事件卡，主页可能有伤停阻塞——都按最省事的方式处理掉。 */
async function clearPopups(page) {
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(50);
    const title = await page.evaluate(() => document.querySelector('#season-dialog[open]') ? document.getElementById('season-dialog-title').textContent : '');
    if (title.includes('三选一')) await page.locator('#reward-skip').click();
    else if (title === '事件卡') await page.locator('#season-dialog-actions button:not([disabled])').first().click();
    else break;
  }
  for (const id of ['#hub-reward', '#hub-event']) if (await page.locator(id).count()) { await page.locator(id).click(); await clearPopups(page); }
  if (await page.locator('#hub-autofix').count()) await page.locator('#hub-autofix').click();
}

/** 等后台模拟停下；途中弹出的本轮比分都关掉。 */
async function settle(page) {
  for (let i = 0; i < 6; i++) {
    await page.waitForFunction(() => document.querySelector('#season-dialog[open]') || (!window.game.seasonUI().busy()
      && (document.querySelector('#hub-play') || document.querySelector('#hub-rest') || document.querySelector('#hub-end'))), null, { timeout: 30000, polling: 100 })
      .catch(async e => { console.error(await page.evaluate(() => ({ next: document.getElementById('hub-next').textContent, busy: window.game.seasonUI().busy(), dlg: document.querySelector('#season-dialog').open, steps: [...document.querySelectorAll('#intro > .step')].filter(x => !x.hidden).map(x => x.id) }))); throw e; });
    if (await page.locator('#season-dialog[open]').count()) await closeRound(page); else return;
  }
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const context = await browser.newContext({ offline: true, hasTouch: true, viewport: { width: 1180, height: 820 } });
    let { page, errors, external } = await open(context);

    // a. 主菜单 → 新赛季 → 阿森纳 + 普通 → 抽签页
    assert(await page.locator('#step-menu').isVisible(), '打开先到主菜单');
    assert(!(await page.locator('#menu-continue').isVisible()), '没有存档时不显示继续赛季');
    await sizesOk(page, '主菜单 iPad');
    await page.screenshot({ path: path.join(out, 'menu.png') });
    await page.locator('#menu-new').click();
    await page.locator('#new-grid [data-club="arsenal"]').click();
    await page.locator('#new-level').selectOption('normal');
    await page.locator('#new-start').click();
    assert(await page.locator('#step-draw').isVisible());
    await page.locator('#draw-skip').click();
    const s0 = await season(page);
    const cards = await page.evaluate(() => [...document.querySelectorAll('#draw-grid .draw-card')].map(c => ({ club: c.dataset.club, venue: c.dataset.venue })));
    assert.equal(cards.length, 8);
    for (let pot = 1; pot <= 4; pot++) assert.equal(cards.filter(c => clubById(c.club).tier === pot).length, 2, `第 ${pot} 档`);
    assert.equal(cards.filter(c => c.venue === 'home').length, 4);
    const node = leagueDraw(seasonClubs.map(c => ({ id: c.id, pot: c.tier, country: c.country })), s0.seed)
      .filter(g => g.home === 'arsenal' || g.away === 'arsenal');
    assert.deepEqual(new Set(cards.map(c => `${c.club}:${c.venue}`)), new Set(node.map(g => g.home === 'arsenal' ? `${g.away}:home` : `${g.home}:away`)));
    assert.equal(s0.level, 'normal');
    await sizesOk(page, '抽签页 iPad');
    await page.screenshot({ path: path.join(out, 'draw.png') });
    ok('a 新赛季抽签：8 个对手、每档 2 个、4 主 4 客，与 Node 同种子一致', `种子 ${s0.seed}`);

    // b. 赛季主页积分榜
    await page.locator('#draw-go').click();
    const rows = await page.evaluate(() => [...document.querySelectorAll('.standings tr[data-club]')].map(r => ({ club: r.dataset.club, me: r.classList.contains('me') })));
    assert.equal(rows.length, 36);
    assert.deepEqual(rows.filter(r => r.me).map(r => r.club), ['arsenal']);
    await sizesOk(page, '赛季主页 iPad');
    await page.screenshot({ path: path.join(out, 'hub.png') });
    ok('b 赛季主页积分榜 36 行，玩家行高亮');

    // c. 第 1 轮开始比赛 → 快进终场 → 继续 → 本轮比分
    await page.locator('#hub-play').click();
    await page.evaluate(() => window.advanceGame(2));
    assert(await page.locator('#prematch').isVisible(), '赛前浮层');
    assert.equal(await page.locator('#prematch-title').textContent(), '联赛阶段第 1 轮');
    const fx = s0.fixtures.find(f => f.round === 1 && (f.home === 'arsenal' || f.away === 'arsenal'));
    const venue = fx.home === 'arsenal' ? '主' : '客';
    const hud = await page.evaluate(() => [...document.querySelectorAll('#hud .team > span')].map(e => e.textContent));
    assert.equal(hud[0], `阿森纳（${venue}）`);
    const opts = await page.evaluate(() => JSON.parse(JSON.stringify(window.game.match().options)));
    assert.equal(opts.seed, fixtureSeed(s0, fx));
    const oppId = fx.home === 'arsenal' ? fx.away : fx.home;
    // 第 6 步起比赛用经营档阵容（带开场体能）；新经营的阵容 = 默认阵容。
    const car = await page.evaluate(() => JSON.parse(JSON.stringify(window.game.seasonUI().career())));
    assert.deepEqual(car.lineup, JSON.parse(JSON.stringify(defaultLineup(clubById('arsenal')))));
    // 第 7 步：主场优势加在真正的主队身上（polish-v1.md B2），与后台模拟同一规则。
    const home = fx.home === 'arsenal';
    assert.deepEqual(opts.teams, JSON.parse(JSON.stringify(playerSetups(fx, home, careerTeam(car, 'arsenal').setup, careerTeam(car, oppId).setup))));
    const oppBase = teamSetup(clubById(oppId).squad, aiLineup(oppId));
    assert.deepEqual(opts.teams[1], JSON.parse(JSON.stringify(home ? oppBase : withHome(oppBase))));
    assert.equal(opts.coaches[1], 'normal');
    await page.screenshot({ path: path.join(out, 'prematch.png') });
    await page.locator('#prematch-start').click();
    await page.evaluate(() => window.advanceGame(120));
    await page.evaluate(() => window.game.finishNow());
    assert(await page.locator('#outro').isVisible() && await page.locator('#season-continue').isVisible(), '终场浮层「继续」');
    const final = await page.evaluate(() => window.game.match().sim.state.score);
    const result = await page.evaluate(() => window.game.seasonResult());
    assert.deepEqual(result.score, venue === '主' ? final : [final[1], final[0]]);
    await page.screenshot({ path: path.join(out, 'final.png') });
    await page.locator('#season-continue').click();
    const round1 = await closeRound(page);
    assert.equal(round1.rows, 18);
    const homeShort = clubById(fx.home).short, awayShort = clubById(fx.away).short;
    assert.equal(round1.me.replace(/\s/g, ''), `${homeShort}${result.score[0]}–${result.score[1]}${awayShort}`);
    const s1 = await season(page);
    assert.deepEqual(s1.fixtures.find(f => f.id === fx.id).result, result);
    const played = await page.evaluate(() => [...document.querySelectorAll('.standings tr[data-club]')].map(r => r.children[2].textContent));
    assert(played.length === 36 && played.every(v => v === '1'), '每队已赛 1 场');
    const prog = await page.evaluate(() => ({ ...window.game.seasonUI().progress }));
    assert(prog.updates >= 5 && prog.lastMs < 5000, `进度 ${JSON.stringify(prog)}`);
    ok('c 赛前浮层轮次名与主客标记、种子与阵容与 Node 一致、终场记录、本轮比分 18 场、每队已赛 1 场', `${homeShort} ${result.score.join('–')} ${awayShort}`);
    ok('g 后台一轮 17 场', `${(prog.lastMs / 1000).toFixed(1)} 秒，进度更新 ${prog.updates} 次`);

    // d. 刷新 → 继续赛季
    const roundLabel = await page.locator('#hub-round').textContent();
    const tableText = await page.locator('.standings').textContent();
    await page.close();
    ({ page, errors, external } = await open(context));
    assert(await page.locator('#menu-continue').isVisible(), '有存档时显示继续赛季');
    await page.locator('#menu-continue').click();
    assert.equal(await page.locator('#hub-round').textContent(), roundLabel);
    assert.equal(await page.locator('.standings').textContent(), tableText);
    assert.deepEqual(await season(page), s1);
    ok('d 刷新后继续赛季，轮次与积分榜不变', roundLabel);

    // e. 自动模拟推进到联赛阶段结束
    let stageMsg = '';
    for (let guard = 0; guard < 12 && (currentRound(await season(page)) ?? 99) <= 8; guard++) {
      await clearPopups(page);
      await page.locator('#hub-auto').click();
      const info = await closeRound(page);
      assert.equal(info.rows, 18);
      if (info.stage) stageMsg = info.stage;
    }
    // 前 8 名不踢附加赛：主页会自动把附加赛两轮跑完，各弹一次比分。
    await settle(page);
    assert.match(stageMsg, /联赛阶段第 \d+ 名/);
    await page.locator('[data-tab="ko"]').click();
    const ties = await page.locator('#hub-pane .tie').count();
    assert(ties >= 8, `淘汰赛分页 ${ties} 对`);
    await page.screenshot({ path: path.join(out, 'knockout.png') });
    await page.locator('[data-tab="fixtures"]').click();
    await page.screenshot({ path: path.join(out, 'fixtures.png') });
    ok('e 自动模拟到联赛阶段结束、阶段提示、淘汰赛对阵', stageMsg);

    // 淘汰赛玩家那场：点球显示与结果一致（若还在赛）
    const sK = await season(page);
    const mine = sK.fixtures.find(f => f.round === currentRound(sK) && !f.result && (f.home === 'arsenal' || f.away === 'arsenal'));
    if (mine) {
      await clearPopups(page);
      await page.locator('#hub-play').click();
      await page.evaluate(() => window.advanceGame(2));
      await page.locator('#prematch-start').click();
      await page.evaluate(() => window.game.finishNow());
      const r = await page.evaluate(() => window.game.seasonResult());
      assert.equal(await page.locator('#final-pens').isVisible(), !!r.pens);
      await page.locator('#season-continue').click();
      await closeRound(page);
      ok('淘汰赛亲自踢一场', `${mine.id} ${r.score.join('–')}${r.pens ? '（点球）' : ''}`);
    }

    // f. 跑完赛季 → 结束页
    await page.evaluate(() => window.game.seasonUI().simulateToEnd());
    const sEnd = await season(page);
    assert(await page.locator('#step-end').isVisible());
    assert((await page.locator('.champion').textContent()).includes(clubById(sEnd.champion).name));
    await sizesOk(page, '结束页 iPad');
    await page.screenshot({ path: path.join(out, 'end.png') });
    ok('f 赛季结束页显示冠军', clubById(sEnd.champion).name);
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    await context.close();

    // h. 手机横屏
    const phone = await browser.newContext({ offline: true, hasTouch: true, viewport: { width: 844, height: 390 } });
    ({ page, errors, external } = await open(phone));
    await sizesOk(page, '主菜单 手机');
    await page.screenshot({ path: path.join(out, 'phone-menu.png') });
    await page.locator('#menu-new').click();
    await sizesOk(page, '新赛季 手机');
    await page.evaluate(() => window.game.seasonUI().newSeason(2026, 'napoli', 'hard'));
    await page.locator('#draw-skip').click();
    await sizesOk(page, '抽签页 手机');
    await page.screenshot({ path: path.join(out, 'phone-draw.png') });
    await page.locator('#draw-go').click();
    await clearPopups(page);
    await sizesOk(page, '赛季主页 手机');
    await page.screenshot({ path: path.join(out, 'phone-hub.png') });
    await page.locator('#hub-auto').click();
    await page.waitForSelector('#season-dialog[open]', { timeout: 30000 });
    await page.screenshot({ path: path.join(out, 'phone-round.png') });
    await closeRound(page);
    await page.evaluate(() => window.game.seasonUI().simulateToEnd());
    await sizesOk(page, '结束页 手机');
    await page.screenshot({ path: path.join(out, 'phone-end.png') });
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    ok('h 两种屏幕：主菜单、新赛季、抽签、主页、结束页可点 ≥ 44、无横向滚动；无报错、无外部请求');
    await phone.close();
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(out, 'season-check.txt'), `# 第 5 步浏览器检查（npm run season-check）\n\n${results.join('\n')}\n`);
})().catch(e => { console.error(e); process.exit(1); });
