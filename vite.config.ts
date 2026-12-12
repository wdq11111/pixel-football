import { defineConfig } from 'vite';

// 两个单文件页面：默认构建 viewer.html（第 2 步俯视调试），--mode game 构建 game.html（第 3 步等距画面）。
export default defineConfig(({ mode }) => {
  const game = mode === 'game';
  const entry = game ? 'game.dev.html' : 'viewer.dev.html';
  const output = game ? 'game.html' : 'viewer.html';
  return {
  build: {
    emptyOutDir: !game,
    target: 'safari16',
    modulePreload: false,
    assetsInlineLimit: 100_000_000, // 卡牌像素图全部内联，保持单文件
    rollupOptions: { input: entry, output: { inlineDynamicImports: true } },
  },
  plugins: [{
    name: 'inline-viewer',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const html = bundle[entry];
        const chunks = Object.values(bundle).filter(file => file.type === 'chunk');
        if (html?.type !== 'asset' || typeof html.source !== 'string' || chunks.length !== 1) {
          throw new Error('Expected one HTML file and one JavaScript chunk');
        }
        const [js] = chunks;
        const script = /<script\b[^>]*\bsrc="[^"]+"[^>]*><\/script>/g;
        if ([...html.source.matchAll(script)].length !== 1) throw new Error('Expected one script tag');
        html.source = html.source.replace(script, () =>
          '<script type="module">\n' + js.code.replace(/<\/script/gi, '<\\/script') + '\n</script>');
        delete bundle[js.fileName];
        delete bundle[entry];
        html.fileName = output;
        bundle[output] = html;
        if (Object.keys(bundle).length !== 1) throw new Error('Unexpected external viewer asset');
      },
    },
  }],
};
});
