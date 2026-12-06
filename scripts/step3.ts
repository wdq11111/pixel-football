// 第 3 步辅助输出：npm run step3 -- sheets → reports/step3/pitch.png（以及之后的小人动作表）。
import { mkdirSync, writeFileSync } from 'node:fs';
import { encodePng } from './png';
import { buildPitch } from '../src/render/pitch';
import type { Layer } from '../src/render/pitch';
import { TRANSPARENT, rgb } from '../src/render/palette';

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
