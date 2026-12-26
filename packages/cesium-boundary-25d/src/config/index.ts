/** config 模块汇出（单一来源） */
export { CbvError } from './cbv-error';
export { DEFAULT_EFFECT_CONFIG, EFFECT_FIELD_REBUILD } from './registry';
export type { EffectConfig, EffectConfigPatch, RebuildTier } from './registry';
export { validateEffectConfig } from './validate-effect-config';
export type { BoundaryRing, NormalizedBoundary, NormalizedBoundaryPolygon } from './normalized-boundary';
