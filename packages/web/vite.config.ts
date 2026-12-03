import { defineConfig } from 'vite';

// base: './' の相対パスで出力し、Worker 上の /games/atbat/ 配下で配信する（wrangler.jsonc の routes）
export default defineConfig({
  base: './',
  build: { outDir: 'dist/games/atbat', emptyOutDir: true, target: 'es2022' },
  // WSL2 から Windows 側のブラウザで開けるよう、全インターフェースで待ち受ける
  server: { host: true },
  preview: { host: true },
});
