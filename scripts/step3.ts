// 第 3 步辅助输出：npm run step3 -- sheets → reports/step3/pitch.png（以及之后的小人动作表）。
import { mkdirSync, writeFileSync } from 'node:fs';
import { encodePng } from './png';
import { buildPitch } from '../src/render/pitch';
import type { Layer } from '../src/render/pitch';
import { TRANSPARENT, pal, rgb } from '../src/render/palette';

export function layersToPng(layers: Layer[], scale = 1) {
  const { width, height } = layers[0];
  const out = new Uint8Array(width * scale * height * scale * 4);
  for (let y = 0; y < height * scale; y++) for (let x = 0; x < width * scale; x++) {
    const i = Math.floor(y / scale) * width + Math.floor(x / scale);
    let c = TRANSPARENT;
    for (const l of layers) if (l.data[i] !== TRANSPARENT) c = l.data[i];
    const o = (y * width * scale + x) * 4;
    if (c !== TRANSPARENT) { const [r, g, b] = rgb(c); out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255; }
  }
  return encodePng(width * scale, height * scale, out);
}

const [command = 'sheets'] = process.argv.slice(2);
if (command === 'sheets') {
  mkdirSync('reports/step3', { recursive: true });
  const t = performance.now();
  const { back, front } = buildPitch();
  console.log(`球场位图 ${back.width}×${back.height}，${(performance.now() - t).toFixed(0)} ms`);
  writeFileSync('reports/step3/pitch.png', layersToPng([back, front]));
}

// 小人动作表：每行一个「动作 × 朝向」，四套球衣各一块。
import { SPRITE_H, SPRITE_W, actions, buildSheet } from '../src/render/sprites';
import { slotColors } from '../src/render/kits';
import type { KitName } from '../src/render/kits';
if (command === 'sheets') {
  const sheet = buildSheet();
  const kitNames: KitName[] = ['blue', 'red', 'blueKeeper', 'redKeeper'];
  const cols = 6, gap = 2, cw = SPRITE_W + gap, ch = SPRITE_H + gap;
  const rows = actions.length * 8;
  const width = kitNames.length * (cols * cw + 8), height = rows * ch;
  const data = new Uint8Array(width * height).fill(pal('#37861C'));
  kitNames.forEach((kit, ki) => {
    const map = slotColors({ kit, skin: ki % 3, hair: ki });
    actions.forEach((a, ai) => sheet[a].forEach((frames, d) => frames.forEach((fr, f) => {
      const ox = ki * (cols * cw + 8) + f * cw, oy = (ai * 8 + d) * ch;
      for (let y = 0; y < SPRITE_H; y++) for (let x = 0; x < SPRITE_W; x++) {
        const s = fr.data[y * SPRITE_W + x];
        if (s) data[(oy + y) * width + ox + x] = map[s];
      }
    })));
  });
  writeFileSync('reports/step3/sprites.png', layersToPng([{ width, height, ox: 0, oy: 0, data }], 3));
  console.log(`动作表 ${actions.length} 动作 × 8 朝向，clipped=${actions.flatMap(a => sheet[a].flat()).reduce((s, f) => s + f.clipped, 0)}`);
}
