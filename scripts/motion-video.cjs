// 录一段比赛画面（跑位对比用）：node scripts/motion-video.cjs <game.html> <输出目录> [秒数] [full|follow] [跳过秒数]
// 用假 rAF 逐帧推进，每 3 帧（1/20 秒）截一张，之后用 ffmpeg 合成视频。
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const [file, outDir, secs = '12', view = 'full', skip = '20'] = process.argv.slice(2);
(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({ offline: true, hasTouch: true, viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(() => {
    let callback, now = 1;
    window.requestAnimationFrame = cb => { callback = cb; return 1; };
    window.advanceGame = (frames, ms = 1000 / 60) => {
      for (let i = 0; i < frames; i++) { const next = callback; if (!next) return; callback = undefined; now += ms; next(now); }
    };
  });
  await page.goto(pathToFileURL(path.resolve(file)).href);
  await page.waitForFunction(() => window.game);
  if (await page.locator('#menu-friendly').isVisible()) await page.locator('#menu-friendly').click();
  if (await page.locator('#step-club').isVisible()) await page.locator('[data-club="arsenal"]').first().tap();
  if (await page.locator('#step-lineup').isVisible()) await page.locator('#lineup-next').tap();
  await page.waitForFunction(() => document.querySelectorAll('#hand .card').length === 4);
  await page.locator('#start').tap();
  const adv = n => page.evaluate(k => window.advanceGame(k), n);
  await adv(Math.round(Number(skip) * 60));
  if (view === 'full') { await page.locator('#cam').click(); await adv(60); }
  const frames = Math.round(Number(secs) * 20);
  for (let i = 0; i < frames; i++) {
    await adv(3);
    await page.screenshot({ path: path.join(outDir, `f${String(i).padStart(4, '0')}.png`) });
  }
  await browser.close();
})();
