<script setup lang="ts">
import { computed, ref } from 'vue';
import { state, exportConfigJSON } from '../state/effect-store';

const tab = ref<'json' | 'code'>('json');
const copied = ref(false);

const configJSON = computed(() => exportConfigJSON());

const accessCode = computed(() => {
  const adcode = state.boundaryAdcode || '320000';
  return `import { BoundaryRenderer, DataVSource } from 'cesium-boundary-25d';

const renderer = new BoundaryRenderer(viewer.scene);
const boundary = await new DataVSource().load('${adcode}');
renderer.create(boundary, ${configJSON.value});`;
});

function download() {
  const blob = new Blob([configJSON.value], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${state.boundaryAdcode || 'boundary'}.boundary.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  } catch {
    // 降级
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="state.exportOpen" class="modal-mask" @click.self="state.exportOpen = false">
      <div class="modal">
        <div class="modal-head">
          <span>导出配置</span>
          <button class="close-btn" @click="state.exportOpen = false">×</button>
        </div>
        <div class="tabs">
          <button :class="{ active: tab === 'json' }" @click="tab = 'json'">配置 JSON</button>
          <button :class="{ active: tab === 'code' }" @click="tab = 'code'">接入代码</button>
        </div>
        <div class="modal-body">
          <textarea readonly :value="tab === 'json' ? configJSON : accessCode"></textarea>
        </div>
        <div class="modal-foot">
          <button class="foot-btn" @click="copy(tab === 'json' ? configJSON : accessCode)">
            {{ copied ? '已复制' : '复制' }}
          </button>
          <button v-if="tab === 'json'" class="foot-btn primary" @click="download">下载 JSON</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
}
.modal {
  width: 560px;
  max-width: 92vw;
  background: var(--panel-bg);
  border: 1px solid var(--panel-border);
  border-radius: var(--radius);
  backdrop-filter: blur(12px);
}
.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid var(--panel-border);
  font-size: 15px;
  font-weight: 600;
}
.close-btn {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 20px;
  cursor: pointer;
}
.tabs {
  display: flex;
  gap: 4px;
  padding: 10px 18px 0;
}
.tabs button {
  padding: 6px 14px;
  background: transparent;
  border: 1px solid var(--panel-border);
  border-radius: 6px 6px 0 0;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  border-bottom: none;
}
.tabs button.active {
  background: rgba(92, 169, 242, 0.12);
  color: var(--accent);
  border-color: var(--accent);
}
.modal-body {
  padding: 14px 18px;
}
.modal-body textarea {
  width: 100%;
  height: 320px;
  background: rgba(0, 0, 0, 0.3);
  border: 1px solid var(--panel-border);
  border-radius: 6px;
  color: var(--text-primary);
  font-family: 'Cascadia Code', 'Consolas', monospace;
  font-size: 12px;
  padding: 12px;
  resize: vertical;
  outline: none;
}
.modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 18px;
}
.foot-btn {
  padding: 7px 16px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--panel-border);
  border-radius: 6px;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
}
.foot-btn.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #0b0f16;
  font-weight: 600;
}
.foot-btn:hover {
  opacity: 0.85;
}
</style>
