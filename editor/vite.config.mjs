import {defineConfig} from 'vite';
export default defineConfig({base:'./',resolve:{alias:[{find:/^i18n-runtime$/,replacement:new URL('./src/i18n-adapter.mjs',import.meta.url).pathname}]},css:{lightningcss:{errorRecovery:true}},build:{assetsInlineLimit:0},define:{'process.env.NODE_ENV':JSON.stringify('production')}});
