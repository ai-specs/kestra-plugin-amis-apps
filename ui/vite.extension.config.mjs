import {defineConfig} from 'vite';
import vue from '@vitejs/plugin-vue';
import postcss from 'postcss';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {prepareShadowStyles} from './.host-sdk/shadow-styles.mjs';

const root = resolve(import.meta.dirname);
const contract = JSON.parse(readFileSync(resolve(root, '.host-sdk/contract.json'), 'utf8'));
const lock = JSON.parse(readFileSync(resolve(root, 'package-lock.json'), 'utf8'));
const componentPackage = lock.packages['node_modules/' + contract.designSystem.package];
if (contract.contractVersion !== 1 || componentPackage?.version !== contract.designSystem.version || componentPackage?.integrity !== contract.designSystem.integrity) {
  throw new Error('Public UI SDK design-system version or integrity mismatch');
}
const shadowStyles = {
  name: 'amis-extension-shadow-styles',
  enforce: 'post',
  async generateBundle(options, bundle) {
    for (const asset of Object.values(bundle)) {
      if (asset.type === 'asset' && asset.fileName.endsWith('.css')) {
        asset.source = await prepareShadowStyles(String(asset.source), postcss);
      }
    }
  }
};
export default defineConfig({
  root,
  base: './',
  plugins: [vue(), shadowStyles],
  define: {'process.env.NODE_ENV': JSON.stringify('production'), 'import.meta.env.NODE_ENV': JSON.stringify('production')},
  build: {
    outDir: resolve(root, 'dist-extension'),
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: {entry: resolve(root, 'src/extension/entry.js'), formats: ['es'], fileName: () => 'entry.js'},
    rollupOptions: {external: [], treeshake: {moduleSideEffects: id => id.endsWith('.css') || id.includes('styleBase')}}
  }
});
