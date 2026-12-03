import { defineConfig } from 'vite';

// base: './' で、どのパスに置いても動く静的サイトとしてビルドする（Cloudflare Pages 等）
export default defineConfig({
  base: './',
  build: { outDir: 'dist', target: 'es2022' },
  // WSL2 から Windows 側のブラウザで開けるよう、全インターフェースで待ち受ける
  server: { host: true },
  preview: { host: true },
});
