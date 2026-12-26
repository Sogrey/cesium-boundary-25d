import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// 库构建：ESM（import ... from 'cesium-boundary-25d'）+ IIFE（<script> 引入，全局变量 CesiumBoundary25d）
// cesium 为 external（peer 依赖，运行时由宿主提供）；@turf/* 打入产物
export default defineConfig({
  build: {
    lib: {
      entry: resolve(__dirname, 'src/index.ts'),
      name: 'CesiumBoundary25d',
      fileName: (format) => (format === 'es' ? 'cesium-boundary-25d.js' : 'cesium-boundary-25d.iife.js'),
      formats: ['es', 'iife'],
    },
    rollupOptions: {
      external: ['cesium'],
      output: {
        // IIFE 产物里 cesium 全局变量名（window.Cesium）
        globals: { cesium: 'Cesium' },
      },
    },
    minify: false,
    sourcemap: false,
  },
});
