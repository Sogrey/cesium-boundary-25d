import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  base: './',
  server: {
    port: 5174,
    // public/cesium 是 Cesium 静态资源（数万个文件），不需要 HMR 监视
    watch: {
      ignored: ['**/public/cesium/**'],
    },
  },
});
