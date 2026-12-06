import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'safari16',
    modulePreload: false,
    assetsInlineLimit: 100_000_000, // 卡牌像素图全部内联，保持单文件
    rollupOptions: { input: 'viewer.dev.html', output: { inlineDynamicImports: true } },
  },
  plugins: [{
    name: 'inline-viewer',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const html = bundle['viewer.dev.html'];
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
        delete bundle['viewer.dev.html'];
        html.fileName = 'viewer.html';
        bundle['viewer.html'] = html;
        if (Object.keys(bundle).length !== 1) throw new Error('Unexpected external viewer asset');
      },
    },
  }],
});
