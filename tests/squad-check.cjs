// 球员卡与阵容浏览器检查（规格 squad-v1.md 验收 8）。
// 运行：npm run squad-check（= npm run build && node --import tsx tests/squad-check.cjs [dist/game.html]）
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { replayMatch, hashMatch } = require('../src/sim/match.ts');
const { clubById, defaultLineup } = require('../src/data/index.ts');
const { autoLineup, teamSetup } = require('../src/sim/roster.ts');
const { kits, resolveKits } = require('../src/render/kits.ts');
const palette = require('../assets/pixel/palette.json').colors.map(c => c.toUpperCase());

const out = path.resolve('reports/step4');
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
      for (let i = 0; i < frames; i++) { const next = callback; callback = undefined; now += ms; next(now); }
    };
  });
  await page.goto(pathToFileURL(filepath).href);
  await page.waitForFunction(() => window.game);
  // 第 5 步起先到主菜单：从「友谊赛」进入赛前三步。
  if (await page.locator('#menu-friendly').isVisible()) await page.locator('#menu-friendly').click();
  return { page, errors, external };
}
const adv = (page, n) => page.evaluate(k => window.advanceGame(k), n);
const lineupOf = page => page.evaluate(() => window.game.setup().lineup);
async function hitSizes(page) {
  return page.evaluate(() => {
    const els = [...document.querySelectorAll('button, select, input')].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    const rects = els.map(el => el.getBoundingClientRect()).filter(r => r.width && r.height);
    return { n: rects.length, minW: Math.min(...rects.map(r => r.width)), minH: Math.min(...rects.map(r => r.height)),
      overflow: document.documentElement.scrollWidth > innerWidth };
  });
}
const sizesOk = (g, where) => {
  assert(g.minW >= 44 && g.minH >= 44, `${where} 最小可点 ${g.minW}x${g.minH}`);
  assert.equal(g.overflow, false, `${where} 横向滚动`);
};

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const context = await browser.newContext({ offline: true, hasTouch: true, viewport: { width: 1180, height: 820 } });
    let { page, errors, external } = await open(context);
    const arsenal = clubById('arsenal');
    const napoli = clubById('napoli');
    const arsenalPos = id => arsenal.squad.find(c => c.id === id).pos;

    // a. 赛前三步：选队 → 组阵（11 + 7 + 5）→ 交换
    assert(await page.locator('#step-club').isVisible(), '第一次打开从选队开始');
    assert.equal(await page.locator('#club-grid .club').count(), 36);
    sizesOk(await hitSizes(page), '选队页');
    await page.screenshot({ path: path.join(out, 'check-club.png') });
    await page.locator('[data-club="arsenal"]').tap();
    assert(await page.locator('#step-lineup').isVisible());
    const counts = await page.evaluate(() => ['#pitch-board', '#bench-row', '#reserve-row'].map(s => document.querySelectorAll(s + ' .pcard').length));
    assert.deepEqual(counts, [11, 7, 5]);
    sizesOk(await hitSizes(page), '组阵页');
    const before = await lineupOf(page);
    assert.deepEqual(before, autoLineup(arsenal.squad, arsenal.formation), '默认阵容 = 自动选阵');
    await page.locator('#pitch-board .pcard').nth(1).tap();
    await page.locator('#pitch-board .pcard').nth(2).tap();
    let l = await lineupOf(page);
    assert.equal(l.starters[1], before.starters[2]); assert.equal(l.starters[2], before.starters[1]);
    await page.locator('#pitch-board .pcard').nth(9).tap(); // 选中再取消
    assert.equal(await page.locator('#pitch-board .pcard').nth(9).getAttribute('aria-pressed'), 'true');
    await page.locator('#pitch-board .pcard').nth(9).tap();
    assert.equal(await page.locator('#pitch-board .pcard').nth(9).getAttribute('aria-pressed'), 'false');
    await page.locator('#pitch-board .pcard').nth(9).tap();
    const reserveIds = await page.evaluate(() => [...document.querySelectorAll('#reserve-row .pcard')].map(e => e.dataset.id));
    const ri = reserveIds.findIndex(id => arsenalPos(id) !== 'GK');
    const reserveId = reserveIds[ri];
    await page.locator('#reserve-row .pcard').nth(ri).tap();
    l = await lineupOf(page);
    assert.equal(l.starters[9], reserveId, '首发 ↔ 看台换人');
    await page.locator('#pitch-board .pcard').nth(9).tap();
    await page.screenshot({ path: path.join(out, 'check-lineup-detail.png') });
    ok('a 赛前三步、组阵 11 + 7 + 5、点卡交换与换人', `首发 9 号位换成 ${reserveId}`);

    // b. 刷新后阵容保持；门将换出后提示不合法；自动选阵恢复
    const saved = l;
    await page.close();
    ({ page, errors, external } = await open(context));
    assert.deepEqual(await page.evaluate(() => window.game.setup().club.id), 'arsenal');
    const reloaded = await lineupOf(page);
    assert.deepEqual(reloaded, saved, '刷新后阵容保持');
    assert(await page.locator('#step-opponent').isVisible(), '选过球队后直接到选对手');
    await page.locator('#opponent-back').tap();
    await page.locator('#pitch-board .pcard').nth(0).tap();
    await page.locator('#pitch-board .pcard').nth(5).tap();
    assert.equal(await page.locator('#lineup-next').isDisabled(), true, '门将换出后不能下一步');
    assert.match(await page.locator('#lineup-error').textContent(), /门将/);
    await page.locator('#lineup-auto').tap();
    assert.deepEqual(await lineupOf(page), autoLineup(arsenal.squad, arsenal.formation));
    assert.equal(await page.locator('#lineup-next').isDisabled(), false);
    // 再做一次换人，带进比赛
    await page.locator('#pitch-board .pcard').nth(10).tap();
    await page.locator('#bench-row .pcard').nth(3).tap(); // 替补第 4 人（不是门将）
    const lineup = await lineupOf(page);
    ok('b 刷新后保持、不合法提示、自动选阵恢复');

    // c. 开赛：teams 与 Node 一致
    await page.locator('#lineup-next').tap();
    await page.locator('#opponent-grid [data-club="napoli"]').tap();
    sizesOk(await hitSizes(page), '选对手页');
    await page.screenshot({ path: path.join(out, 'check-opponent.png') });
    await page.locator('#start').tap();
    const teams = await page.evaluate(() => window.game.match().options.teams);
    assert.deepEqual(teams, [teamSetup(arsenal.squad, lineup), teamSetup(napoli.squad, defaultLineup(napoli))]);
    ok('c 比赛阵容与 Node 生成一致', `${teams[0].players.length} + ${teams[1].players.length} 人`);

    // d. 名牌是短名
    await page.locator('[data-speed="4"]').click();
    await adv(page, 90);
    const cardsById = id => { const [club, l2] = id < 18 ? [arsenal, lineup] : [napoli, defaultLineup(napoli)]; const cid = [...l2.starters, ...l2.bench][id % 18]; return club.squad.find(c => c.id === cid); };
    const labels = await page.evaluate(() => window.game.labels());
    assert(labels.length >= 5, `名牌 ${labels.length} 个`);
    for (const { id, text } of labels) {
      const short = cardsById(id).short;
      assert.equal(text, short.length > 10 ? short.slice(0, 9) + '…' : short, `球员 ${id}`);
    }
    await page.screenshot({ path: path.join(out, 'check-match-names.png') });
    ok('d 名牌显示短名', labels.slice(0, 6).map(x => x.text).join('、'));

    // e. 缓冲区只有调色板颜色，且两队上衣中间色都出现
    const k = resolveKits('arsenal', 'napoli');
    const shirts = [kits[k.home].shirt[1], kits[k.away].shirt[1]].map(c => c.toUpperCase());
    const pal = await page.evaluate(([pal, shirts]) => {
      const r = window.game.renderer;
      const data = r.buffer.getContext('2d').getImageData(0, 0, r.bw, r.bh).data;
      const set = new Set(pal); const hex = v => v.toString(16).padStart(2, '0').toUpperCase();
      let bad = 0; const seen = shirts.map(() => 0);
      for (let i = 0; i < data.length; i += 4) {
        const c = '#' + hex(data[i]) + hex(data[i + 1]) + hex(data[i + 2]);
        if (!set.has(c)) bad++;
        shirts.forEach((s, j) => { if (s === c) seen[j]++; });
      }
      return { bad, seen };
    }, [palette, shirts]);
    assert.equal(pal.bad, 0);
    assert(pal.seen.every(n => n > 0), `上衣色像素 ${pal.seen}`);
    ok('e 只有调色板颜色，两队上衣色都出现', `${shirts.join(' / ')} 各 ${pal.seen.join(' / ')} 像素`);

    // f. 换人下拉显示名字，换人成功
    await page.locator('#play').click();
    await page.locator('#menu').click();
    const options = await page.evaluate(() => [...document.querySelectorAll('#sub-in option')].map(o => o.textContent));
    const benchShort = lineup.bench.map(id => arsenal.squad.find(c => c.id === id).short);
    assert(options.length === 7 && options.every((t, i) => t.includes(benchShort[i])), `替补下拉 ${options}`);
    const inId = await page.evaluate(() => Number(document.querySelector('#sub-in').options[2].value));
    const outId = await page.evaluate(() => Number(document.querySelector('#sub-out').options[6].value));
    await page.selectOption('#sub-out', String(outId));
    await page.selectOption('#sub-in', String(inId));
    await page.locator('#sub-send').click();
    await page.locator('#menu').click();
    await page.locator('#play').click();
    await adv(page, 10);
    const subbed = await page.evaluate(id => window.game.match().sim.state.players[id].onPitch, inId);
    assert.equal(subbed, true, '换人成功');
    ok('f 换人下拉显示名字、换人成功', options[2]);

    // g. 页面重放哈希与 Node 一致（推进到某一 tick 暂停比较）
    await adv(page, 900);
    await page.locator('#play').click();
    const at = await page.evaluate(() => ({ replay: window.game.match().getReplay(), tick: window.game.match().tick, hash: window.game.hashMatch() }));
    const node = replayMatch(at.replay.options, at.replay.commands);
    while (node.tick < at.tick) node.step();
    assert.equal(hashMatch(node), at.hash);
    ok('g 页面与 Node 重放哈希一致', `tick ${at.tick}，${at.replay.commands.length} 条命令`);
    assert.deepEqual(errors, []); assert.deepEqual(external, []);

    // h. 手机横屏
    const phoneContext = await browser.newContext({ offline: true, hasTouch: true, viewport: { width: 844, height: 390 } });
    const phone = await open(phoneContext);
    sizesOk(await hitSizes(phone.page), '手机选队页');
    await phone.page.locator('[data-club="real"]').tap();
    sizesOk(await hitSizes(phone.page), '手机组阵页');
    await phone.page.locator('#pitch-board .pcard').nth(4).tap();
    await phone.page.screenshot({ path: path.join(out, 'check-lineup-phone.png') });
    await phone.page.locator('#lineup-next').tap();
    sizesOk(await hitSizes(phone.page), '手机选对手页');
    assert.deepEqual(phone.errors, []);
    ok('h 两种屏幕可点 ≥ 44、无横向滚动');
    fs.writeFileSync(path.join(out, 'squad-check.txt'), results.join('\n') + `\nchromium=${browser.version()}\n`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
