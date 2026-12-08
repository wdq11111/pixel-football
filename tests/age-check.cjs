// 第 9 步浏览器检查（规格 age-v1.md 验收 8）：球队/转会分页显示年龄、下一季弹「退役与青训」、青训新人进名单、存档一致。
// 运行：npm run step9-check（= npm run build && node --import tsx tests/age-check.cjs [dist/game.html]）
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const out = path.resolve('reports/step9');
fs.mkdirSync(out, { recursive: true });
const filepath = path.resolve(process.argv[2] ?? 'dist/game.html');
const results = [];
const ok = (name, detail = '') => { const t = `✓ ${name}${detail ? '：' + detail : ''}`; results.push(t); console.log(t); };

(async () => {
  const browser = await chromium.launch(process.env.VIEWER_CHROMIUM ? { executablePath: process.env.VIEWER_CHROMIUM } : {});
  try {
    for (const viewport of [{ width: 1180, height: 820 }, { width: 844, height: 390 }]) {
      const context = await browser.newContext({ offline: true, hasTouch: true, viewport });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      await page.addInitScript(() => {
        let callback, now = 1;
        window.requestAnimationFrame = cb => { callback = cb; return 1; };
        window.advanceGame = (n, ms = 1000 / 60) => { for (let i = 0; i < n; i++) { const f = callback; callback = undefined; now += ms; if (f) f(now); } };
      });
      await page.goto(pathToFileURL(filepath).href);
      await page.waitForFunction(() => window.game);
      await page.evaluate(() => window.game.seasonUI().newSeason(31337, 'lens', 'normal'));
      // 抽签页 → 主页
      await page.locator('#draw-skip').click();
      await page.locator('#draw-go').click();
      await page.evaluate(() => window.game.seasonUI().render());
      // a. 球队分页有年龄列
      await page.evaluate(() => document.querySelector('#hub-tabs [data-tab="team"]').click());
      const ages = await page.evaluate(() => [...document.querySelectorAll('.squad-table td.age')].map(td => Number(td.textContent)));
      assert(ages.length >= 18 && ages.every(a => a >= 16 && a <= 42), `球队年龄 ${ages.join(',')}`);
      const c1 = await page.evaluate(() => window.game.seasonUI().career());
      ok(`a ${viewport.width} 球队分页显示年龄`, `${ages.length} 人，平均 ${(ages.reduce((x, y) => x + y, 0) / ages.length).toFixed(1)} 岁`);
      // b. 转会分页按年龄排序
      await page.evaluate(() => document.querySelector('#hub-tabs [data-tab="market"]').click());
      await page.selectOption('select[data-filter="sort"]', 'young');
      const mAges = await page.evaluate(() => [...document.querySelectorAll('.market td.age')].map(td => Number(td.textContent)));
      assert(mAges.length > 10, '转会列表有人');
      assert.deepEqual([...mAges].sort((x, y) => x - y), mAges, '按年龄从小到大');
      ok(`b ${viewport.width} 转会分页年龄列、按年龄排序`, `最小 ${mAges[0]} 岁`);
      // c. 跑完一季 → 下一季 → 退役与青训
      await page.evaluate(() => window.game.seasonUI().simulateToEnd());
      assert(await page.locator('#step-end').isVisible());
      await page.locator('#end-next').click();
      await page.waitForSelector('#season-dialog[open]');
      const title = await page.locator('#season-dialog-title').textContent();
      assert(title.includes('退役与青训'), title);
      const lines = await page.evaluate(() => [...document.querySelectorAll('#aging-report p')].map(p => p.textContent));
      assert(lines.some(l => l.includes('青训')), `报告：${lines.join(' / ')}`);
      await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))));
      await page.screenshot({ path: path.join(out, `aging-${viewport.width}.png`) });
      await page.locator('#season-dialog-actions button').last().click();
      assert(await page.locator('#step-draw').isVisible(), '确认后进抽签');
      const c2 = await page.evaluate(() => window.game.seasonUI().career());
      assert.equal(c2.seasonNo, 2);
      const youth = Object.keys(c2.youth ?? {}).filter(id => c2.owners[id] === 'lens');
      assert(youth.length >= 1, '玩家队有青训');
      assert(youth.every(id => c2.players[id]), '青训有经营状态');
      ok(`c ${viewport.width} 下一季弹「退役与青训」、青训进名单`, lines.join(' / ').slice(0, 160));
      // d. 刷新后存档一致（青训卡片能重新登记）
      await page.reload();
      await page.waitForFunction(() => window.game);
      const back = await page.evaluate(() => JSON.parse(localStorage.getItem('pf-career')));
      assert.equal(back.seasonNo, 2);
      await page.locator('#menu-continue').click();
      await page.evaluate(() => document.querySelector('#hub-tabs [data-tab="team"]')?.click());
      const names = await page.evaluate(() => [...document.querySelectorAll('.squad-table td.tl')].map(td => td.textContent));
      const youthNames = Object.entries(back.youth).filter(([id]) => back.owners[id] === 'lens').map(([, y]) => y.name);
      assert(youthNames.every(n => names.includes(n)), `刷新后球队页有青训 ${youthNames}`);
      ok(`d ${viewport.width} 刷新后继续，青训新人仍在球队页`, youthNames.join('、'));
      assert.equal(c1.club, 'lens');
      assert.deepEqual(errors, []);
      await context.close();
    }
    fs.writeFileSync(path.join(out, 'age-check.txt'), results.join('\n') + '\n');
    console.log('全部通过');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
