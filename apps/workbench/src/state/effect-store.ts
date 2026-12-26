import { reactive, readonly } from 'vue';
import {
  DEFAULT_EFFECT_CONFIG,
  validateEffectConfig,
  type EffectConfig,
} from 'cesium-boundary-25d';

/** 区划级联选择状态 */
export interface RegionState {
  province: { adcode: string; name: string } | null;
  city: { adcode: string; name: string } | null;
  district: { adcode: string; name: string } | null;
  loading: boolean;
  error: string | null;
}

/** 工作台全局状态 */
export const state = reactive({
  config: { ...DEFAULT_EFFECT_CONFIG } as EffectConfig,
  region: {
    province: null,
    city: null,
    district: null,
    loading: false,
    error: null,
  } as RegionState,
  /** 当前渲染边界名称（用于 UI 显示） */
  boundaryName: '' as string,
  boundaryAdcode: '' as string,
  /** 图层显隐 */
  layerVisible: { top: true, wall: true, bottom: true } as Record<'top' | 'wall' | 'bottom', boolean>,
  /** Toast */
  toast: null as string | null,
  /** 导出弹窗开关 */
  exportOpen: false,
});

/** 字段分组（UI 组织用） */
export interface FieldGroup {
  key: string;
  label: string;
  fields: { key: string; label: string; type: 'number' | 'color' | 'boolean' }[];
}

export const FIELD_GROUPS: FieldGroup[] = [
  {
    key: 'form',
    label: '形体层次',
    fields: [
      { key: 'bufferMeters', label: '缓冲宽度 (m)', type: 'number' },
      { key: 'liftHeightMeters', label: '抬升高度 (m)', type: 'number' },
      { key: 'wallThicknessDegrees', label: '墙体厚度 (°)', type: 'number' },
      { key: 'southOffsetDegrees', label: '南向偏移 (°)', type: 'number' },
    ],
  },
  {
    key: 'layer',
    label: '图层显隐',
    fields: [
      { key: 'top', label: '顶面', type: 'boolean' },
      { key: 'wall', label: '伪墙体', type: 'boolean' },
      { key: 'bottom', label: '底面', type: 'boolean' },
    ],
  },
  {
    key: 'top',
    label: '顶面与墙体',
    fields: [
      { key: 'topColor', label: '缓冲颜色', type: 'color' },
      { key: 'wallColor', label: '墙体颜色', type: 'color' },
      { key: 'bottomColor', label: '底面颜色', type: 'color' },
    ],
  },
  {
    key: 'outline',
    label: '轮廓线',
    fields: [
      { key: 'topOutlineColor', label: '内边线颜色', type: 'color' },
      { key: 'topOutlineWidthPixels', label: '内边线宽度 (px)', type: 'number' },
      { key: 'bottomOutlineColor', label: '外边线颜色', type: 'color' },
      { key: 'bottomOutlineWidthPixels', label: '外边线宽度 (px)', type: 'number' },
    ],
  },
  {
    key: 'imagery',
    label: '影像与遮罩',
    fields: [
      { key: 'enableImageryClip', label: '影像裁剪', type: 'boolean' },
      { key: 'clipOcclusion', label: '遮挡裁剪', type: 'boolean' },
      { key: 'showInnerMask', label: '内部遮罩', type: 'boolean' },
      { key: 'innerMaskColor', label: '内部遮罩颜色', type: 'color' },
      { key: 'showOuterMask', label: '外部遮罩', type: 'boolean' },
      { key: 'outerMaskColor', label: '外部遮罩颜色', type: 'color' },
    ],
  },
  {
    key: 'sweep',
    label: '边界扫光',
    fields: [
      { key: 'sweepEnabled', label: '启用扫光', type: 'boolean' },
      { key: 'sweepColor', label: '扫光颜色', type: 'color' },
      { key: 'sweepSpeedMultiplier', label: '扫光速度 (×)', type: 'number' },
      { key: 'sweepPlaying', label: '播放状态', type: 'boolean' },
    ],
  },
  {
    key: 'innerSweep',
    label: '区域内部扫光',
    fields: [
      { key: 'innerSweepEnabled', label: '启用内部扫光', type: 'boolean' },
      { key: 'innerSweepColor', label: '内部扫光颜色', type: 'color' },
      { key: 'innerSweepLineWidth', label: '边线宽度 (×)', type: 'number' },
      { key: 'innerSweepSpeedMultiplier', label: '内部扫光速度 (×)', type: 'number' },
      { key: 'innerSweepPlaying', label: '播放状态', type: 'boolean' },
    ],
  },
];

/** 数值字段范围（用于 slider min/max/step） */
export const FIELD_RANGES: Record<string, { min: number; max: number; step: number }> = {
  bufferMeters: { min: 0, max: 10000, step: 100 },
  liftHeightMeters: { min: 0, max: 20000, step: 200 },
  wallThicknessDegrees: { min: 0, max: 0.15, step: 0.005 },
  southOffsetDegrees: { min: 0, max: 0.25, step: 0.005 },
  topOutlineWidthPixels: { min: 0, max: 10, step: 0.5 },
  bottomOutlineWidthPixels: { min: 0, max: 10, step: 0.1 },
  sweepSpeedMultiplier: { min: 0.1, max: 20, step: 0.1 },
  innerSweepLineWidth: { min: 0.25, max: 5, step: 0.25 },
  innerSweepSpeedMultiplier: { min: 0.1, max: 20, step: 0.1 },
};

/** 设置单个参数（经校验后写入 config；非法值回滚并 toast） */
export function setParam(key: keyof EffectConfig, value: unknown): void {
  const patch: Record<string, unknown> = { [key]: value };
  try {
    validateEffectConfig({ ...state.config, ...patch });
  } catch (err) {
    showToast((err as Error).message);
    return;
  }
  (state.config as Record<string, unknown>)[key as string] = value;
}
/** 设置图层显隐 */
export function setLayerVisible(layer: 'top' | 'wall' | 'bottom', visible: boolean): void {
  state.layerVisible[layer] = visible;
}

/** 导出配置 JSON 字符串 */
export function exportConfigJSON(): string {
  return JSON.stringify(state.config, null, 2);
}

/** Toast */
let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function showToast(msg: string): void {
  state.toast = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = null;
  }, 3500);
}

export const readOnlyState = readonly(state);
