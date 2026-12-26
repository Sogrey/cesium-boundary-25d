<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import {
  FIELD_GROUPS,
  FIELD_RANGES,
  state,
  setParam,
  setLayerVisible,
  showToast,
} from '../state/effect-store';
import { applyConfig, applyLayerVisible, loadAndRender, loadNodes } from '../scene/viewer';
import { DEFAULT_EFFECT_CONFIG, type EffectConfig } from 'cesium-boundary-25d';

const collapsed = ref(false);
const provinces = ref<{ adcode: string; name: string }[]>([]);
const cities = ref<{ adcode: string; name: string }[]>([]);
const districts = ref<{ adcode: string; name: string }[]>([]);

onMounted(async () => {
  // 窄屏（<640px）默认收起面板，给地图留出视口
  if (window.innerWidth < 640) collapsed.value = true;
  // 加载省份列表（国家根 100000）
  try {
    const nodes = await loadNodes('100000');
    provinces.value = nodes.map((n) => ({ adcode: n.adcode, name: n.name }));
  } catch {
    // 忽略：省列表加载失败不阻塞默认渲染
  }
  // 默认加载江苏省
  await selectProvince('320000', '江苏省');
});

async function selectProvince(adcode: string, name: string) {
  state.region.province = { adcode, name };
  state.region.city = null;
  state.region.district = null;
  cities.value = [];
  districts.value = [];
  await loadAndRender(adcode);
  try {
    const nodes = await loadNodes(adcode);
    cities.value = nodes.map((n) => ({ adcode: n.adcode, name: n.name }));
  } catch {
    // 叶节点等忽略
  }
}

async function selectCity(adcode: string, name: string) {
  state.region.city = { adcode, name };
  state.region.district = null;
  districts.value = [];
  await loadAndRender(adcode);
  if (!state.region.province) return;
  try {
    const nodes = await loadNodes(adcode);
    districts.value = nodes.map((n) => ({ adcode: n.adcode, name: n.name }));
  } catch {
    // 忽略
  }
}

async function selectDistrict(adcode: string, name: string) {
  state.region.district = { adcode, name };
  await loadAndRender(adcode);
}

/** 切换参数 */
function onNumber(key: string, value: number) {
  setParam(key as keyof EffectConfig, value);
  applyConfig({ [key]: value } as Partial<EffectConfig>);
}
function onColor(key: string, value: string) {
  setParam(key as keyof EffectConfig, value);
  applyConfig({ [key]: value } as Partial<EffectConfig>);
}
function onBoolean(key: string, value: boolean) {
  setParam(key as keyof EffectConfig, value);
  applyConfig({ [key]: value } as Partial<EffectConfig>);
}
function onLayer(layer: 'top' | 'wall' | 'bottom', value: boolean) {
  setLayerVisible(layer, value);
  applyLayerVisible(layer, value);
}

function resetDefaults() {
  Object.assign(state.config, DEFAULT_EFFECT_CONFIG);
  applyConfig({ ...DEFAULT_EFFECT_CONFIG });
  showToast('已恢复默认配置');
}

/** 防抖 slider（拖动时实时预览） */
let sliderTimer: ReturnType<typeof setTimeout> | null = null;
function onSlider(key: string, value: number) {
  setParam(key as keyof EffectConfig, value);
  if (sliderTimer) clearTimeout(sliderTimer);
  sliderTimer = setTimeout(() => {
    applyConfig({ [key]: value } as Partial<EffectConfig>);
  }, 30);
}

/** 模板用：安全读取 config 字段（避免 string 索引类型问题） */
function cfg(key: string): unknown {
  return (state.config as Record<string, unknown>)[key];
}
function cfgStr(key: string): string {
  return String((state.config as Record<string, unknown>)[key] ?? '');
}
</script>

<template>
  <aside class="inspector" :class="{ collapsed }">
    <div class="inspector-head">
      <div v-if="!collapsed" class="brand">
        <span class="brand-dot"></span>
        <div>
          <div class="brand-title">cesium-boundary-25d</div>
          <div class="brand-sub">配置工作台</div>
        </div>
      </div>
      <span v-else class="brand-dot"></span>
      <button class="collapse-btn" @click="collapsed = !collapsed" :title="collapsed ? '展开' : '收起'">
        {{ collapsed ? '›' : '‹' }}
      </button>
    </div>

    <div v-show="!collapsed" class="inspector-body">
      <!-- 区划选择 -->
      <section class="group">
        <div class="group-title">行政区划</div>
        <div class="cascade">
          <select class="wb-input" :value="state.region.province?.adcode ?? ''" @change="(e) => selectProvince((e.target as HTMLSelectElement).value, (e.target as HTMLSelectElement).selectedOptions[0]?.text ?? '')">
            <option value="" disabled>选择省</option>
            <option v-for="p in provinces" :key="p.adcode" :value="p.adcode">{{ p.name }}</option>
          </select>
          <select class="wb-input" :value="state.region.city?.adcode ?? ''" :disabled="!state.region.province" @change="(e) => selectCity((e.target as HTMLSelectElement).value, (e.target as HTMLSelectElement).selectedOptions[0]?.text ?? '')">
            <option value="" disabled>选择市</option>
            <option v-for="c in cities" :key="c.adcode" :value="c.adcode">{{ c.name }}</option>
          </select>
          <select class="wb-input" :value="state.region.district?.adcode ?? ''" :disabled="!state.region.city" @change="(e) => selectDistrict((e.target as HTMLSelectElement).value, (e.target as HTMLSelectElement).selectedOptions[0]?.text ?? '')">
            <option value="" disabled>选择区县</option>
            <option v-for="d in districts" :key="d.adcode" :value="d.adcode">{{ d.name }}</option>
          </select>
        </div>
        <div v-if="state.region.loading" class="loading">加载中…</div>
        <div v-if="state.region.error" class="error">{{ state.region.error }}</div>
        <div v-if="state.boundaryName" class="current-name">
          当前：{{ state.boundaryName }}（{{ state.boundaryAdcode }}）
        </div>
      </section>

      <!-- 参数分组 -->
      <section v-for="group in FIELD_GROUPS" :key="group.key" class="group">
        <div class="group-title">{{ group.label }}</div>

        <template v-if="group.key === 'layer'">
          <div v-for="f in group.fields" :key="f.key" class="row">
            <span class="row-label">{{ f.label }}</span>
            <div class="wb-switch" :class="{ on: state.layerVisible[f.key as 'top' | 'wall' | 'bottom'] }" @click="onLayer(f.key as 'top' | 'wall' | 'bottom', !state.layerVisible[f.key as 'top' | 'wall' | 'bottom'])"></div>
          </div>
        </template>

        <template v-else>
          <div v-for="f in group.fields" :key="f.key" class="row">
            <!-- boolean -->
            <template v-if="f.type === 'boolean'">
              <span class="row-label">{{ f.label }}</span>
              <div class="wb-switch" :class="{ on: cfg(f.key) }" @click="onBoolean(f.key, !cfg(f.key))"></div>
            </template>
            <!-- number + slider -->
            <template v-else-if="f.type === 'number'">
              <div class="row-flex">
                <span class="row-label">{{ f.label }}</span>
                <input
                  class="num-input"
                  type="number"
                  :value="cfg(f.key)"
                  @change="(e) => onNumber(f.key, Number((e.target as HTMLInputElement).value))"
                />
              </div>
              <input
                class="wb-slider"
                type="range"
                :min="FIELD_RANGES[f.key]?.min ?? 0"
                :max="FIELD_RANGES[f.key]?.max ?? 100"
                :step="FIELD_RANGES[f.key]?.step ?? 1"
                :value="cfg(f.key)"
                @input="(e) => onSlider(f.key, Number((e.target as HTMLInputElement).value))"
              />
            </template>
            <!-- color -->
            <template v-else-if="f.type === 'color'">
              <div class="row-flex">
                <span class="row-label">{{ f.label }}</span>
                <div class="color-wrap">
                  <input class="wb-color-input" type="color" :value="cfgStr(f.key).slice(0, 7)" @input="(e) => onColor(f.key, (e.target as HTMLInputElement).value + cfgStr(f.key).slice(7))" />
                  <input class="hex-input" type="text" :value="cfgStr(f.key)" @change="(e) => onColor(f.key, (e.target as HTMLInputElement).value)" />
                </div>
              </div>
            </template>
          </div>
        </template>
      </section>

      <!-- 操作 -->
      <section class="group">
        <button class="reset-btn" @click="resetDefaults">恢复默认配置</button>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.inspector {
  position: absolute;
  left: 16px;
  top: 16px;
  bottom: 16px;
  width: min(340px, 46vw);
  min-width: 260px;
  background: var(--panel-bg);
  border: 1px solid var(--panel-border);
  border-radius: var(--radius);
  backdrop-filter: blur(12px);
  display: flex;
  flex-direction: column;
  z-index: 20;
  transition: width 0.25s ease;
}
.inspector.collapsed {
  width: 52px;
  min-width: 0;
}
.inspector-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  border-bottom: 1px solid var(--panel-border);
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
}
.brand-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 8px var(--accent);
  flex-shrink: 0;
}
.brand-title {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.3px;
}
.brand-sub {
  font-size: 11px;
  color: var(--text-muted);
}
.collapse-btn {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 18px;
  cursor: pointer;
  padding: 2px 8px;
  border-radius: 6px;
}
.collapse-btn:hover {
  background: rgba(255, 255, 255, 0.06);
}
.inspector-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px 16px 20px;
}
.group {
  margin-bottom: 18px;
}
.group-title {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 1px;
  text-transform: uppercase;
  color: var(--text-muted);
  margin-bottom: 10px;
}
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.row-flex {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  margin-bottom: 6px;
}
.row-label {
  font-size: 13px;
  color: var(--text-secondary);
}
.num-input {
  width: 80px;
  padding: 4px 8px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--panel-border);
  border-radius: 5px;
  color: var(--text-primary);
  font-size: 12px;
  outline: none;
  text-align: right;
}
.color-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
}
.hex-input {
  width: 90px;
  padding: 4px 6px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--panel-border);
  border-radius: 5px;
  color: var(--text-primary);
  font-size: 11px;
  outline: none;
  font-family: monospace;
}
.cascade {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.loading {
  font-size: 12px;
  color: var(--accent);
  margin-top: 8px;
}
.error {
  font-size: 12px;
  color: var(--danger);
  margin-top: 8px;
  word-break: break-all;
}
.current-name {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 8px;
}
.reset-btn {
  width: 100%;
  padding: 8px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--panel-border);
  border-radius: 6px;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  transition: all 0.15s;
}
.reset-btn:hover {
  background: var(--accent-soft);
  color: var(--accent);
  border-color: var(--accent);
}
</style>
