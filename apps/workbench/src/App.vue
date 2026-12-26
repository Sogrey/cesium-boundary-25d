<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import InspectorPanel from './components/InspectorPanel.vue';
import ExportConfigDialog from './components/ExportConfigDialog.vue';
import { initScene, destroyScene } from './scene/viewer';
import { state } from './state/effect-store';

const sceneHost = ref<HTMLElement | null>(null);

onMounted(async () => {
  if (sceneHost.value) await initScene(sceneHost.value);
});

onBeforeUnmount(() => {
  destroyScene();
});
</script>

<template>
  <div class="workbench">
    <!-- Cesium 画布 -->
    <div ref="sceneHost" class="scene-host"></div>

    <!-- 左缘检查器 -->
    <InspectorPanel />

    <!-- 顶部右胶囊 -->
    <div class="top-capsule">
      <button class="capsule-btn primary" @click="state.exportOpen = true">
        导出配置
      </button>
    </div>

    <!-- Toast -->
    <Transition name="toast">
      <div v-if="state.toast" class="toast">{{ state.toast }}</div>
    </Transition>

    <!-- 导出弹窗 -->
    <ExportConfigDialog />
  </div>
</template>

<style scoped>
.workbench {
  position: relative;
  width: 100%;
  height: 100%;
}
.scene-host {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.scene-host :deep(.cesium-viewer),
.scene-host :deep(.cesium-widget),
.scene-host :deep(canvas) {
  width: 100% !important;
  height: 100% !important;
  display: block;
}
.scene-host :deep(.cesium-viewer-bottom) {
  display: none;
}
.scene-host :deep(.cesium-widget-credits) {
  display: none !important;
}
.top-capsule {
  position: absolute;
  right: 16px;
  top: 16px;
  z-index: 20;
}
.capsule-btn {
  padding: 8px 18px;
  background: var(--panel-bg);
  border: 1px solid var(--panel-border);
  border-radius: 999px;
  color: var(--text-primary);
  font-size: 13px;
  cursor: pointer;
  backdrop-filter: blur(12px);
  transition: all 0.15s;
}
.capsule-btn.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #0b0f16;
  font-weight: 600;
}
.capsule-btn:hover {
  opacity: 0.88;
}
.toast {
  position: absolute;
  bottom: 28px;
  left: 50%;
  transform: translateX(-50%);
  background: var(--panel-bg);
  border: 1px solid var(--panel-border);
  border-radius: 8px;
  padding: 10px 18px;
  font-size: 13px;
  color: var(--danger);
  z-index: 30;
  backdrop-filter: blur(12px);
}
.toast-enter-active,
.toast-leave-active {
  transition: all 0.25s;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(10px);
}
</style>
