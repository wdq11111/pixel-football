// Optional browser smoke test. Run with Node --import tsx and playwright-core available.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { createRequire } = require('node:module');
const { chromium } = require('playwright-core');

(async () => {
  const { Simulation, hashState } = await import('../src/sim/index.ts');
  const filepath = path.resolve(process.argv[2] ?? 'dist/viewer.html');
  const html = fs.readFileSync(filepath, 'utf8');
  assert.equal([...html.matchAll(/<script\b/g)].length, 1);
  assert(!/<script\b[^>]*\bsrc=|<link\b[^>]*\bhref=/i.test(html));
  const browser = await chromium.launch({
    executablePath: process.env.VIEWER_CHROMIUM ?? undefined,
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const context = await browser.newContext({
      offline: true, hasTouch: true, isMobile: true, viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    const external = [];
    const errors = [];
    page.on('request', request => { if (/^https?:/.test(request.url())) external.push(request.url()); });
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      let callback;
      let now = 1;
      window.requestAnimationFrame = cb => { callback = cb; return 1; };
      window.advanceViewer = (frames, milliseconds = 125) => {
        for (let i = 0; i < frames; i++) {
          const next = callback;
          if (!next) throw new Error('Viewer animation callback missing');
          callback = undefined;
          next(now);
          now += milliseconds;
        }
      };
    });
    await page.goto(pathToFileURL(filepath).href);
    await page.waitForFunction(() => document.querySelectorAll('select').length === 11);
    await page.evaluate(() => window.advanceViewer(1));
    const geometry = await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      const rect = canvas.getBoundingClientRect();
      const scale = Math.min(canvas.clientWidth / 115, canvas.clientHeight / 77);
      const controls = Array.from(document.querySelectorAll('button, select, input'))
        .filter(el => el.getClientRects().length).map(el => el.getBoundingClientRect());
      return {
        x: rect.left + canvas.clientLeft + canvas.clientWidth / 2 - 49 * scale,
        y: rect.top + canvas.clientTop + canvas.clientHeight / 2,
        height: Math.min(...controls.map(r => r.height)), width: Math.min(...controls.map(r => r.width)),
        horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
        painted: canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3] > 0,
      };
    });
    assert(geometry.width >= 44 && geometry.height >= 44);
    assert.equal(geometry.horizontalOverflow, false);
    assert(geometry.painted);
    await page.touchscreen.tap(geometry.x, geometry.y);
    assert.equal(await page.locator('#player').inputValue(), '0');

    const expected = new Simulation({ seed: 42 });
    const choices = [['3-5-2', 'possession', 'high', 'low'], ['4-4-2', 'direct', 'low', 'high']];
    for (const team of [0, 1]) {
      const fields = ['formation', 'style', 'pressing', 'defensiveLine'];
      for (const [i, value] of choices[team].entries()) {
        await page.locator('#tactics-' + team + ' select').nth(i).selectOption(value);
        expected.queueCommand(i === 0 ? { team, targetTick: 0, type: 'setFormation', formation: value } :
          { team, targetTick: 0, type: 'setTactic', field: fields[i], value });
      }
    }
    await page.locator('#player').selectOption('6');
    await page.locator('#instruction').selectOption('man_mark');
    await page.locator('#mark').selectOption('18');
    await page.locator('#send').click();
    expected.queueCommand({ team: 0, targetTick: 0, type: 'playerInstruction',
      playerId: 6, kind: 'man_mark', targetPlayerId: 18 });
    await page.locator('#player').selectOption('25');
    await page.locator('#instruction').selectOption('forward_run');
    await page.locator('#send').click();
    expected.queueCommand({ team: 1, targetTick: 0, type: 'playerInstruction', playerId: 25, kind: 'forward_run' });
    assert.equal(await page.locator('#clock').textContent(), '00:00');
    for (const speed of [1, 2, 4]) {
      const button = page.locator(`[data-speed="${speed}"]`);
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
    }
    await page.locator('#play').click();
    await page.evaluate(() => window.advanceViewer(5));
    await page.locator('#play').click();
    const stopped = await page.locator('#clock').textContent();
    assert.notEqual(stopped, '00:00');
    await page.evaluate(() => window.advanceViewer(4));
    assert.equal(await page.locator('#clock').textContent(), stopped);
    await page.locator('#play').click();
    await page.evaluate(() => window.advanceViewer(750));
    const result = {
      score: await page.locator('#score').textContent(),
      clock: await page.locator('#clock').textContent(),
      phase: await page.locator('#phase').textContent(),
      stats: await page.locator('.summary').innerText(),
    };
    const hashes = [hashState(expected.state)];
    while (expected.step()) if (expected.state.tick % 600 === 0) hashes.push(hashState(expected.state));
    assert.equal(result.score, expected.state.score.join('–'));
    assert.equal(result.clock, '90:00');
    assert.equal(result.phase, '全场结束');
    assert(await page.locator('#play').isDisabled());
    const [a, b] = expected.getStats();
    assert(result.stats.includes('射门 ' + a.shots + ' / ' + b.shots));
    assert(result.stats.includes('控球 ' + a.possession.toFixed(0) + '% / ' + b.possession.toFixed(0) + '%'));
    await page.locator('#seed').fill('88');
    await page.locator('#reset').click();
    await page.evaluate(() => window.advanceViewer(1));
    assert.equal(await page.locator('#clock').textContent(), '00:00');
    assert.equal(await page.locator('#tactics-0 select').first().inputValue(), '4-3-3');
    assert.deepEqual(external, []);
    const viteRequire = createRequire(require.resolve('vite/package.json'));
    const { buildSync } = viteRequire('esbuild');
    const [bundle] = buildSync({
      entryPoints: [path.join(__dirname, '../src/sim/index.ts')],
      platform: 'browser', bundle: true, format: 'iife', globalName: 'FootballEngine', write: false,
    }).outputFiles;
    await page.addScriptTag({ content: bundle.text });
    const browserHashes = await page.evaluate(({ options, commands }) => {
      const { replay, hashState } = window.FootballEngine;
      const sim = replay(options, commands);
      const result = [hashState(sim.state)];
      while (sim.step()) if (sim.state.tick % 600 === 0) result.push(hashState(sim.state));
      return result;
    }, expected.getReplay());
    assert.deepEqual(browserHashes, hashes);
    assert.deepEqual(errors, []);
    console.log(`chromium=${browser.version()} fileOffline=true httpRequests=${external.length} pageErrors=${errors.length} viewport=1180x820 touch=true canvasPainted=true minHit=${geometry.width}x${geometry.height} CSSpx`);
    console.log(`sidebarCommands=10 matchesNode=true speeds=1/2/4 pause=true resetSeed=88 score=${result.score} clock=${result.clock} phase=${result.phase}`);
    console.log(result.stats);
    console.log('nodeChromiumHashSamples=' + hashes.length + ' match=true final=' + hashes.at(-1));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
