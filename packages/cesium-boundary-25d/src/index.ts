/**
 * cesium-boundary-25d：把行政区划边界渲染成伪 2.5D 地景的 CesiumJS 插件。
 *
 * 公开导出：
 * - BoundaryRenderer：渲染器（create / updateParams / setLayerVisible / destroy）
 * - DataVSource / GeoJsonSource：数据源（load / loadNodes）
 * - DEFAULT_EFFECT_CONFIG / validateEffectConfig：效果配置
 * - CbvError：统一错误（CBV-xxx 码）
 */
export { BoundaryRenderer } from './render/boundary-renderer';
export type { BoundaryLayerId } from './render/boundary-renderer';
export { DataVSource } from './source/datav-source';
export type { DataVSourceOptions } from './source/datav-source';
export { GeoJsonSource } from './source/geojson-source';
export type { GeoJsonSourceOptions } from './source/geojson-source';
export type {
  BoundaryLevel,
  BoundaryNode,
  BoundarySource,
  BoundarySourceOptions,
  LoadOptions,
} from './source/boundary-source';
export {
  DEFAULT_EFFECT_CONFIG,
  EFFECT_FIELD_REBUILD,
  validateEffectConfig,
  CbvError,
} from './config';
export type {
  EffectConfig,
  EffectConfigPatch,
  RebuildTier,
  BoundaryRing,
  NormalizedBoundary,
  NormalizedBoundaryPolygon,
} from './config';
