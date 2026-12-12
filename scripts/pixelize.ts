// 命令行像素化：assets/raw → assets/pixel。
// 算法不重写：直接从 tools/pixelizer.html 里取出 PixelCore 代码执行，保证和网页版同一份算法。
// 用法：npm run pixelize -- [输入目录=assets/raw] [输出目录=assets/pixel] [--outline=auto|on|off]
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from './png';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

interface Spec { width: number; height: number }
interface Prepared extends Spec { path: string; data: Uint8ClampedArray; outline: boolean }
interface Core {
  defaults: { tolerance: number; saturation: number; contrast: number; outline: string };
  prepare(src: { width: number; height: number; data: Uint8ClampedArray }, path: string, o: Core['defaults']): Prepared;
  generatePalette(images: Prepared[], tolerance?: number): string[];
  paletteJSON(colors: string[]): string;
  makeMapper(colors: string[]): (image: Prepared, outline: string) => Uint8ClampedArray;
}

export function loadCore(): Core {
  const html = readFileSync(join(root, 'tools/pixelizer.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const code = scripts.find(s => s.includes('root.PixelCore ='));
  if (!code) throw new Error('tools/pixelizer.html 里找不到 PixelCore');
  new Function(code)();
  return (globalThis as unknown as { PixelCore: Core }).PixelCore;
}

function listPngs(dir: string, base = dir): string[] {
  return readdirSync(dir).sort().flatMap(f => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? listPngs(p, base) : f.toLowerCase().endsWith('.png') ? [relative(base, p)] : [];
  });
}

export function pixelize(inDir: string, outDir: string, outline = 'auto') {
  const core = loadCore();
  const settings = { ...core.defaults, outline };
  const paths = listPngs(inDir);
  if (!paths.length) throw new Error(`${inDir} 里没有 PNG`);
  const prepared = paths.map(p => {
    const img = decodePng(readFileSync(join(inDir, p)));
    return core.prepare({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }, p, settings);
  });
  const colors = core.generatePalette(prepared, settings.tolerance);
  const render = core.makeMapper(colors);
  const files = new Map<string, Uint8Array>();
  prepared.forEach(img => files.set(img.path, encodePng(img.width, img.height, render(img, outline))));
  files.set('palette.json', Buffer.from(core.paletteJSON(colors)));
  for (const [p, data] of files) {
    const out = join(outDir, p);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, data);
  }
  return files;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = args.find(a => a.startsWith('--outline='))?.slice(10) ?? 'auto';
  const [inDir = join(root, 'assets/raw'), outDir = join(root, 'assets/pixel')] = args.filter(a => !a.startsWith('--'));
  if (!existsSync(inDir)) throw new Error(`找不到输入目录 ${inDir}`);
  const files = pixelize(inDir, outDir, flag);
  console.log(`已输出 ${files.size - 1} 张 PNG + palette.json 到 ${outDir}`);
}
