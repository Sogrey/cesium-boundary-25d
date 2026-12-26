/**
 * 效果配置字段注册表（单一来源）：
 * - TS 类型 EffectConfig 由注册表派生；
 * - DEFAULT_EFFECT_CONFIG 与 validateEffectConfig 均由注册表驱动；
 * - 每个字段标注 rebuild 级别（geometry / material / imagery），供 updateParams 分级路由。
 */

/** 颜色格式：#RRGGBB 或 #RRGGBBAA */
export const CSS_COLOR_PATTERN = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

/** 字段变更触发的重渲染分级 */
export type RebuildTier = 'geometry' | 'material' | 'imagery';

export type ParamUnit = 'm' | '°' | 'px' | '×';

export type EffectFieldDef =
  | {
      readonly type: 'number';
      readonly default: number;
      readonly min: number;
      readonly max: number;
      readonly step: number;
      readonly unit: ParamUnit;
      readonly label: string;
      readonly rebuild: RebuildTier;
    }
  | {
      readonly type: 'color';
      readonly default: string;
      readonly label: string;
      readonly rebuild: RebuildTier;
    }
  | {
      readonly type: 'boolean';
      readonly default: boolean;
      readonly label: string;
      readonly rebuild: RebuildTier;
    };

/** 26 字段注册表 */
export const EFFECT_FIELD_REGISTRY = {
  bufferMeters: { type: 'number', default: 2000, min: 0, max: 10000, step: 100, unit: 'm', label: '缓冲宽度', rebuild: 'geometry' },
  liftHeightMeters: { type: 'number', default: 0, min: 0, max: 20000, step: 200, unit: 'm', label: '抬升高度', rebuild: 'geometry' },
  wallThicknessDegrees: { type: 'number', default: 0.03, min: 0, max: 0.15, step: 0.005, unit: '°', label: '墙体厚度', rebuild: 'geometry' },
  southOffsetDegrees: { type: 'number', default: 0.06, min: 0, max: 0.25, step: 0.005, unit: '°', label: '南向偏移', rebuild: 'geometry' },
  topColor: { type: 'color', default: '#5CA9F2FF', label: '缓冲颜色', rebuild: 'material' },
  topOutlineColor: { type: 'color', default: '#DBFAFFE6', label: '内边线颜色', rebuild: 'material' },
  topOutlineWidthPixels: { type: 'number', default: 2.0, min: 0, max: 10, step: 0.5, unit: 'px', label: '内边线宽度', rebuild: 'material' },
  wallColor: { type: 'color', default: '#2E6BD8FF', label: '墙体颜色', rebuild: 'material' },
  bottomColor: { type: 'color', default: '#123C8CF2', label: '底面颜色', rebuild: 'material' },
  bottomOutlineColor: { type: 'color', default: '#5CA9F2A6', label: '外边线颜色', rebuild: 'material' },
  bottomOutlineWidthPixels: { type: 'number', default: 1.8, min: 0, max: 10, step: 0.1, unit: 'px', label: '外边线宽度', rebuild: 'material' },
  enableImageryClip: { type: 'boolean', default: true, label: '影像裁剪', rebuild: 'imagery' },
  clipOcclusion: { type: 'boolean', default: true, label: '遮挡裁剪', rebuild: 'geometry' },
  showInnerMask: { type: 'boolean', default: false, label: '内部遮罩', rebuild: 'material' },
  innerMaskColor: { type: 'color', default: '#081D3347', label: '内部遮罩颜色', rebuild: 'material' },
  showOuterMask: { type: 'boolean', default: false, label: '外部遮罩', rebuild: 'geometry' },
  outerMaskColor: { type: 'color', default: '#081D3399', label: '外部遮罩颜色', rebuild: 'material' },
  sweepEnabled: { type: 'boolean', default: true, label: '边界扫光', rebuild: 'material' },
  sweepColor: { type: 'color', default: '#DBFAFFE6', label: '边界扫光颜色', rebuild: 'material' },
  sweepSpeedMultiplier: { type: 'number', default: 1, min: 0.1, max: 20, step: 0.1, unit: '×', label: '边界扫光速度', rebuild: 'material' },
  sweepPlaying: { type: 'boolean', default: true, label: '边界扫光播放态', rebuild: 'material' },
  innerSweepEnabled: { type: 'boolean', default: false, label: '区域内部扫光', rebuild: 'material' },
  innerSweepColor: { type: 'color', default: '#DBFAFFE6', label: '内部扫光颜色', rebuild: 'material' },
  innerSweepLineWidth: { type: 'number', default: 1, min: 0.25, max: 5, step: 0.25, unit: '×', label: '内部扫光边线宽度', rebuild: 'material' },
  innerSweepSpeedMultiplier: { type: 'number', default: 1, min: 0.1, max: 20, step: 0.1, unit: '×', label: '内部扫光速度', rebuild: 'material' },
  innerSweepPlaying: { type: 'boolean', default: true, label: '内部扫光播放态', rebuild: 'material' },
} as const satisfies Record<string, EffectFieldDef>;

type ConfigValueOf<Def extends EffectFieldDef> =
  Def extends { type: 'number' } ? number
  : Def extends { type: 'color' } ? string
  : Def extends { type: 'boolean' } ? boolean
  : never;

/** 效果配置对外类型（与注册表一一同构） */
export type EffectConfig = {
  [K in keyof typeof EFFECT_FIELD_REGISTRY]: ConfigValueOf<(typeof EFFECT_FIELD_REGISTRY)[K]>;
};

/** 配置补丁 */
export type EffectConfigPatch = Partial<EffectConfig>;

/** 默认效果配置 */
export const DEFAULT_EFFECT_CONFIG: EffectConfig = buildDefaultEffectConfig();

function buildDefaultEffectConfig(): EffectConfig {
  const config: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(EFFECT_FIELD_REGISTRY)) {
    config[name] = def.default;
  }
  return Object.freeze(config) as EffectConfig;
}

/** 字段 → 重建级别映射（updateParams 分级路由单一来源） */
export const EFFECT_FIELD_REBUILD: Readonly<Record<keyof EffectConfig, RebuildTier>> = buildEffectFieldRebuild();

function buildEffectFieldRebuild(): Readonly<Record<keyof EffectConfig, RebuildTier>> {
  const map: Record<string, RebuildTier> = {};
  for (const [name, def] of Object.entries(EFFECT_FIELD_REGISTRY) as Array<[string, EffectFieldDef]>) {
    map[name] = def.rebuild;
  }
  return map as Readonly<Record<keyof EffectConfig, RebuildTier>>;
}
