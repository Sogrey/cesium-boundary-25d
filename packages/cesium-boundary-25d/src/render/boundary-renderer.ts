import * as Cesium from 'cesium';
import {
  CbvError,
  DEFAULT_EFFECT_CONFIG,
  EFFECT_FIELD_REBUILD,
  validateEffectConfig,
  type EffectConfig,
  type EffectConfigPatch,
  type NormalizedBoundary,
  type RebuildTier,
} from '../config';
import * as geo from '../geometry';
import { createClippedImageryProvider } from '../imagery/clipped-imagery-provider';
import { createInnerSweepMaterial, createOutlineMaterial, createSolidBoundaryColorMaterial } from './materials';

// ---------------------------------------------------------------------------
// 渲染内部常量（不入 schema）
// ---------------------------------------------------------------------------
/** 经纬偏移比（lonShift = latShift * 0.22） */
const LON_LAT_SHIFT_RATIO = 0.22;
/** 顶面高度补偿（+20m） */
const TOP_HEIGHT_COMPENSATION_M = 20;
/** 伪墙体单层坐标偏移比例（墙带与顶部外轮廓保持贴合） */
const WALL_LAYER_RATIO = 0.5;
/** 底面高度（2m） */
const BOTTOM_FACE_HEIGHT_M = 2;
/** 底面外露边线高度（4m） */
const BOTTOM_EDGE_HEIGHT_M = 4;
/** 内部遮罩面高度（6m） */
const INNER_MASK_HEIGHT_M = 6;
/** 顶部轮廓亮线高于顶面 4m */
const TOP_OUTLINE_HEIGHT_OFFSET_M = 4;
/** 扫光基准周期（1×=4s；速度倍率即周期除数） */
const SWEEP_BASE_PERIOD_SECONDS = 4;
/** 区域内部扫光面高度（2m） */
const INNER_SWEEP_HEIGHT_M = 2;
/** 外部遮罩面高度（2m） */
const OUTER_MASK_HEIGHT_M = 2;
/** 外部遮罩矩形相对并集包围盒的外扩度数 */
const OUTER_MASK_PADDING_DEGREES = 20;

/** rebuild 级别高低序（geometry > material > imagery） */
const REBUILD_TIER_ORDER: Readonly<Record<RebuildTier, number>> = {
  imagery: 0,
  material: 1,
  geometry: 2,
};

type RendererState = 'idle' | 'rendered' | 'destroyed';

/** 取要素各多边形的外环（忽略洞），供外部遮罩挖洞 */
function featureOuterRingsOnly(feature: geo.BoundaryFeature): geo.BoundaryFeature | null {
  const polygons = geo.featurePolygons(feature);
  const filled = polygons.map((polygon) => [polygon[0]]);
  if (filled.length === 0) return null;
  return {
    type: 'Feature',
    properties: { ...feature.properties },
    geometry:
      filled.length === 1
        ? { type: 'Polygon', coordinates: filled[0] }
        : { type: 'MultiPolygon', coordinates: filled },
  };
}

/** 可独立显隐的渲染层 */
export type BoundaryLayerId = 'top' | 'wall' | 'bottom';

/** 跨图元共享的 8 个材质实例 */
interface SharedMaterials {
  top: Cesium.Material;
  wall: Cesium.Material;
  bottom: Cesium.Material;
  topOutline: Cesium.Material;
  bottomEdge: Cesium.Material;
  innerSweep: Cesium.Material;
  innerMask: Cesium.Material;
  outerMask: Cesium.Material;
}

/**
 * 伪 2.5D 边界渲染器：
 * - create：缺省字段补 DEFAULT_EFFECT_CONFIG；已渲染态调用 = 隐式销毁重建（换区划）；
 * - updateParams：合并 → 校验 → 按实际变更字段的最高 rebuild 级别路由；
 * - setLayerVisible：只切图元 show，不重建几何；
 * - destroy：幂等。
 */
export class BoundaryRenderer {
  private readonly _scene: Cesium.Scene;
  private readonly _primitives: Cesium.Primitive[] = [];
  private _state: RendererState = 'idle';
  private _boundary: NormalizedBoundary | null = null;
  private _config: EffectConfig | null = null;
  private _materials: SharedMaterials | null = null;
  private _baseFeature: geo.BoundaryFeature | null = null;
  private _topOutlinePrimitives: Cesium.Primitive[] = [];
  private _bottomOutlinePrimitives: Cesium.Primitive[] = [];
  private _bottomOutlineFeature: geo.BoundaryFeature | null = null;
  private readonly _layerVisible: Record<BoundaryLayerId, boolean> = {
    top: true,
    wall: true,
    bottom: true,
  };
  private readonly _layerPrimitives: Record<BoundaryLayerId, Cesium.Primitive[]> = {
    top: [],
    wall: [],
    bottom: [],
  };
  private _imageryLayer: Cesium.ImageryLayer | null = null;
  private _sweepPhase = 0;
  private _innerSweepPhase = 0;
  private _sweepListenerAttached = false;
  private _sweepLastWallClockMs: number | null = null;

  constructor(scene: Cesium.Scene) {
    this._scene = scene;
  }

  /** 一次调用渲染 / 换区划重渲染 */
  create(boundary: NormalizedBoundary, config?: EffectConfigPatch): void {
    if (this._state === 'destroyed') {
      throw new CbvError(
        'CBV-410',
        'Cannot call create on a destroyed BoundaryRenderer. Construct a new instance instead.',
      );
    }
    geo.validateNormalizedBoundaryShape(boundary);
    const patch = (config ?? {}) as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...DEFAULT_EFFECT_CONFIG, ...patch };
    const nextConfig = validateEffectConfig(merged);

    this.clearPrimitives();
    this.removeImageryLayer();
    this._boundary = boundary;
    this._config = nextConfig;
    this.renderAll(boundary, nextConfig);
    this.syncImageryLayer(nextConfig);
    this.syncSweepListener(nextConfig.sweepEnabled || nextConfig.innerSweepEnabled);
    this._state = 'rendered';
  }

  /** 更新效果参数（增量；按实际变更字段的最高 rebuild 级别路由） */
  updateParams(patch: EffectConfigPatch): void {
    if (this._state !== 'rendered') {
      throw new CbvError(
        'CBV-410',
        `Cannot update params in state '${this._state}': updateParams requires a boundary created by create() and an instance that has not been destroyed.`,
      );
    }
    const previousConfig = this._config!;
    const merged: Record<string, unknown> = { ...previousConfig, ...(patch ?? {}) };
    const nextConfig = validateEffectConfig(merged);

    const patchRecord = (patch ?? {}) as Record<string, unknown>;
    let highestTier: RebuildTier | null = null;
    let topOutlineWidthChanged = false;
    let bottomOutlineWidthChanged = false;
    let imageryClipChanged = false;
    let sweepChanged = false;
    for (const name of Object.keys(patchRecord)) {
      if (patchRecord[name] === previousConfig[name as keyof EffectConfig]) continue;
      const tier = EFFECT_FIELD_REBUILD[name as keyof EffectConfig];
      if (highestTier === null || REBUILD_TIER_ORDER[tier] > REBUILD_TIER_ORDER[highestTier]) {
        highestTier = tier;
      }
      if (name === 'topOutlineWidthPixels') topOutlineWidthChanged = true;
      if (name === 'bottomOutlineWidthPixels') bottomOutlineWidthChanged = true;
      if (name === 'enableImageryClip') imageryClipChanged = true;
      if (
        name === 'sweepEnabled' ||
        name === 'sweepColor' ||
        name === 'sweepSpeedMultiplier' ||
        name === 'sweepPlaying' ||
        name === 'innerSweepEnabled' ||
        name === 'innerSweepColor' ||
        name === 'innerSweepLineWidth' ||
        name === 'innerSweepSpeedMultiplier' ||
        name === 'innerSweepPlaying'
      ) {
        sweepChanged = true;
      }
    }

    try {
      this.applyTier(
        highestTier,
        nextConfig,
        topOutlineWidthChanged,
        bottomOutlineWidthChanged,
        imageryClipChanged,
        sweepChanged,
      );
    } catch (error) {
      this.rollbackTier(highestTier, previousConfig);
      throw error;
    }
    this._config = nextConfig;
  }

  /** 按最高级别应用一次 patch（只改场景，不提交 _config） */
  private applyTier(
    tier: RebuildTier | null,
    nextConfig: EffectConfig,
    topOutlineWidthChanged: boolean,
    bottomOutlineWidthChanged: boolean,
    imageryClipChanged: boolean,
    sweepChanged: boolean,
  ): void {
    if (tier === null) return;
    if (tier === 'imagery') {
      this.syncImageryLayer(nextConfig);
      return;
    }
    if (tier === 'material') {
      this.applyMaterialTier(nextConfig, topOutlineWidthChanged, bottomOutlineWidthChanged, sweepChanged);
      if (imageryClipChanged) this.syncImageryLayer(nextConfig);
      return;
    }
    this.clearPrimitives();
    this.renderAll(this._boundary!, nextConfig);
    this.syncImageryLayer(nextConfig);
    if (sweepChanged) this.syncSweepListener(nextConfig.sweepEnabled || nextConfig.innerSweepEnabled);
  }

  /** 应用失败回滚：把场景退回上一次有效配置 */
  private rollbackTier(tier: RebuildTier | null, previousConfig: EffectConfig): void {
    try {
      if (tier === 'geometry') {
        this.clearPrimitives();
        this.renderAll(this._boundary!, previousConfig);
        this.syncImageryLayer(previousConfig);
        this.syncSweepListener(previousConfig.sweepEnabled || previousConfig.innerSweepEnabled);
      } else if (tier === 'material') {
        this.applyMaterialTier(previousConfig, true, true, true);
        this.syncImageryLayer(previousConfig);
      } else if (tier === 'imagery') {
        this.syncImageryLayer(previousConfig);
      }
    } catch {
      // 回滚失败：场景停在当前状态，原始错误继续上抛
    }
  }

  /** 材质级应用：对 8 个共享材质 uniform 赋新值；轮廓宽度仅重建该层；扫光回写 uniform */
  private applyMaterialTier(
    config: EffectConfig,
    rebuildTopOutline: boolean,
    rebuildBottomOutline: boolean,
    sweepChanged: boolean,
  ): void {
    if (!this._materials || !this._baseFeature) {
      this.clearPrimitives();
      this.renderAll(this._boundary!, config);
      if (sweepChanged) this.syncSweepListener(config.sweepEnabled || config.innerSweepEnabled);
      return;
    }
    const topColor = Cesium.Color.fromCssColorString(config.topColor);
    this._materials.top.uniforms.u_color = topColor;
    this._materials.wall.uniforms.u_color = Cesium.Color.fromCssColorString(config.wallColor);
    this._materials.bottom.uniforms.color = Cesium.Color.fromCssColorString(config.bottomColor);
    this._materials.topOutline.uniforms.color = Cesium.Color.fromCssColorString(config.topOutlineColor);
    this._materials.bottomEdge.uniforms.color = Cesium.Color.fromCssColorString(config.bottomOutlineColor);
    this._materials.innerMask.uniforms.color = this.innerMaskFaceColor(config);
    this._materials.outerMask.uniforms.color = Cesium.Color.fromCssColorString(config.outerMaskColor);

    if (rebuildTopOutline) {
      this.removePrimitives(this._topOutlinePrimitives);
      const topZ = config.liftHeightMeters + TOP_HEIGHT_COMPENSATION_M;
      this._topOutlinePrimitives = this.addFeatureOutlines(
        this._baseFeature,
        topZ + TOP_OUTLINE_HEIGHT_OFFSET_M,
        this._materials.topOutline,
        config.topOutlineWidthPixels,
      );
    }

    if (rebuildBottomOutline) {
      this.removePrimitives(this._bottomOutlinePrimitives);
      this._bottomOutlinePrimitives = this._bottomOutlineFeature
        ? this.addFeatureOutlines(
            this._bottomOutlineFeature,
            BOTTOM_EDGE_HEIGHT_M,
            this._materials.bottomEdge,
            config.bottomOutlineWidthPixels,
            'bottom',
          )
        : [];
    }

    if (sweepChanged) {
      this.syncSweepState(config);
      this.syncSweepListener(config.sweepEnabled || config.innerSweepEnabled);
    }
  }

  /** 外部遮罩几何：世界矩形 − 三形状外轮廓填充并集 */
  private buildOuterMaskFeature(shapes: Array<geo.BoundaryFeature | null>): geo.BoundaryFeature | null {
    const valid = shapes.filter((shape): shape is geo.BoundaryFeature => !!shape && !!shape.geometry);
    if (valid.length === 0) return null;
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    for (const shape of valid) {
      for (const polygon of geo.featurePolygons(shape)) {
        for (const ring of polygon) {
          for (const position of ring) {
            const [lon, lat] = position as [number, number];
            if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
            if (lon < minLon) minLon = lon;
            if (lon > maxLon) maxLon = lon;
            if (lat < minLat) minLat = lat;
            if (lat > maxLat) maxLat = lat;
          }
        }
      }
    }
    if (!Number.isFinite(minLon)) return null;
    const lonPad = Math.max(OUTER_MASK_PADDING_DEGREES, (maxLon - minLon) * 2);
    const latPad = Math.max(OUTER_MASK_PADDING_DEGREES, (maxLat - minLat) * 2);
    const west = Math.max(-180, minLon - lonPad);
    const east = Math.min(180, maxLon + lonPad);
    const south = Math.max(-85, minLat - latPad);
    const north = Math.min(85, maxLat + latPad);
    let mask: geo.BoundaryFeature | null = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [west, south],
            [east, south],
            [east, north],
            [west, north],
            [west, south],
          ],
        ],
      },
    };
    for (const shape of valid) {
      const filled = featureOuterRingsOnly(shape);
      if (!filled) continue;
      mask = geo.differenceFeature(mask, filled);
      if (!mask) return null;
    }
    return mask;
  }

  /** 内部遮罩面生效色：showInnerMask 关 → 全透明 */
  private innerMaskFaceColor(config: EffectConfig): Cesium.Color {
    return config.showInnerMask
      ? Cesium.Color.fromCssColorString(config.innerMaskColor)
      : Cesium.Color.fromCssColorString('#00000000');
  }

  /** preUpdate 相位推进（两套扫光独立速率、互不干扰；暂停零 uniform 写入） */
  private advanceSweepPhase(): void {
    const nowMs = performance.now();
    const dtSeconds =
      this._sweepLastWallClockMs === null ? 0 : Math.max(0, (nowMs - this._sweepLastWallClockMs) / 1000);
    this._sweepLastWallClockMs = nowMs;
    const config = this._config;
    if (config === null || this._materials === null) return;
    if (config.sweepPlaying) {
      this._sweepPhase =
        (this._sweepPhase + (dtSeconds * config.sweepSpeedMultiplier) / SWEEP_BASE_PERIOD_SECONDS) % 1;
      this._materials.top.uniforms.u_sweepPhase = this._sweepPhase;
    }
    if (config.innerSweepPlaying) {
      this._innerSweepPhase =
        (this._innerSweepPhase + (dtSeconds * config.innerSweepSpeedMultiplier) / SWEEP_BASE_PERIOD_SECONDS) % 1;
      this._materials.innerSweep.uniforms.u_sweepPhase = this._innerSweepPhase;
    }
  }

  /** 材质（重）建后回写两套扫光 uniform（相位存实例，重建不重置） */
  private syncSweepState(config: EffectConfig): void {
    if (this._materials === null) return;
    const boundaryUniforms = this._materials.top.uniforms;
    boundaryUniforms.u_sweepColor = Cesium.Color.fromCssColorString(config.sweepColor);
    boundaryUniforms.u_sweepPhase = this._sweepPhase;
    boundaryUniforms.u_sweepEnabled = config.sweepEnabled ? 1 : 0;

    const innerUniforms = this._materials.innerSweep.uniforms;
    innerUniforms.u_sweepColor = Cesium.Color.fromCssColorString(config.innerSweepColor);
    innerUniforms.u_sweepPhase = this._innerSweepPhase;
    innerUniforms.u_sweepEnabled = config.innerSweepEnabled ? 1 : 0;
    innerUniforms.u_sweepLineScale = config.innerSweepLineWidth;
  }

  /** 扫光监听挂 / 摘（随任一扫光启用门控；幂等） */
  private syncSweepListener(enabled: boolean): void {
    if (enabled && !this._sweepListenerAttached) {
      this._scene.preUpdate.addEventListener(this.advanceSweepPhase, this);
      this._sweepListenerAttached = true;
      this._sweepLastWallClockMs = null;
    } else if (!enabled && this._sweepListenerAttached) {
      this._scene.preUpdate.removeEventListener(this.advanceSweepPhase, this);
      this._sweepListenerAttached = false;
      this._sweepLastWallClockMs = null;
    }
  }

  /** 视图层显隐：只改该组图元的 show，不重建几何、不改配置 */
  setLayerVisible(layer: BoundaryLayerId, visible: boolean): void {
    if (this._state === 'destroyed') {
      throw new CbvError(
        'CBV-410',
        'Cannot set layer visibility on a destroyed BoundaryRenderer. Construct a new instance instead.',
      );
    }
    this._layerVisible[layer] = visible;
    for (const primitive of this._layerPrimitives[layer]) primitive.show = visible;
  }

  /** 销毁：幂等 */
  destroy(): void {
    this.syncSweepListener(false);
    this.removeImageryLayer();
    this.clearPrimitives();
    this._boundary = null;
    this._config = null;
    this._materials = null;
    this._baseFeature = null;
    this._state = 'destroyed';
  }

  /** 影像级同步：按 enableImageryClip 幂等挂接 / 摘除裁剪影像层 */
  private syncImageryLayer(config: EffectConfig): void {
    if (!config.enableImageryClip) {
      this.removeImageryLayer();
      return;
    }
    if (this._imageryLayer !== null) return;
    const imageryLayers = this._scene.imageryLayers;
    if (!imageryLayers) return;
    if (!this._baseFeature) return;
    const provider = createClippedImageryProvider(this._baseFeature);
    this._imageryLayer = imageryLayers.addImageryProvider(provider);
  }

  /** 移除已挂接的裁剪影像层（幂等） */
  private removeImageryLayer(): void {
    if (this._imageryLayer === null) return;
    const imageryLayers = this._scene.imageryLayers;
    if (imageryLayers) imageryLayers.remove(this._imageryLayer, true);
    this._imageryLayer = null;
  }

  /** 移除本渲染器创建的全部图元（幂等） */
  private clearPrimitives(): void {
    while (this._primitives.length > 0) {
      const primitive = this._primitives.pop()!;
      this._scene.primitives.remove(primitive);
    }
    this._topOutlinePrimitives = [];
    this._bottomOutlinePrimitives = [];
    this._bottomOutlineFeature = null;
    this._layerPrimitives.top = [];
    this._layerPrimitives.wall = [];
    this._layerPrimitives.bottom = [];
  }

  /** 从场景与内部登记中移除一组图元（仅轮廓定点重建用） */
  private removePrimitives(primitives: Cesium.Primitive[]): void {
    for (const primitive of primitives) {
      this._scene.primitives.remove(primitive);
      const index = this._primitives.indexOf(primitive);
      if (index >= 0) this._primitives.splice(index, 1);
      for (const layer of ['top', 'wall', 'bottom'] as const) {
        const layerIndex = this._layerPrimitives[layer].indexOf(primitive);
        if (layerIndex >= 0) this._layerPrimitives[layer].splice(layerIndex, 1);
      }
    }
  }

  /** 底面遮挡差集回退链：先差集，失败回退原始面，再失败保留未裁剪面 */
  private differenceWithFallback(
    subject: geo.BoundaryFeature,
    occluder: geo.BoundaryFeature,
    baseFeature: geo.BoundaryFeature,
  ): geo.BoundaryFeature | null {
    try {
      return geo.differenceFeature(subject, occluder);
    } catch {
      try {
        return geo.differenceFeature(subject, baseFeature) ?? subject;
      } catch {
        return subject;
      }
    }
  }

  /**
   * 分层渲染：
   * 底面南向偏移 + 遮挡差集 → 内部遮罩 → 内部扫光 → 带洞顶面 + 伪墙体 → 外部遮罩 → 顶轮廓亮线。
   */
  private renderAll(boundary: NormalizedBoundary, config: EffectConfig): void {
    const baseFeature = geo.normalizedBoundaryToFeature(boundary);
    this._baseFeature = baseFeature;

    const topColor = Cesium.Color.fromCssColorString(config.topColor);
    const topZ = config.liftHeightMeters + TOP_HEIGHT_COMPENSATION_M;
    this._bottomOutlinePrimitives = [];
    this._bottomOutlineFeature = null;
    let topShape: geo.BoundaryFeature | null = null;
    let wallShape: geo.BoundaryFeature | null = null;
    let bottomShape: geo.BoundaryFeature | null = null;

    // 0. 跨图元共享材质实例缓存
    this._materials = {
      top: createSolidBoundaryColorMaterial(topColor),
      wall: createSolidBoundaryColorMaterial(Cesium.Color.fromCssColorString(config.wallColor)),
      bottom: createOutlineMaterial(Cesium.Color.fromCssColorString(config.bottomColor)),
      topOutline: createOutlineMaterial(Cesium.Color.fromCssColorString(config.topOutlineColor)),
      bottomEdge: createOutlineMaterial(Cesium.Color.fromCssColorString(config.bottomOutlineColor)),
      innerSweep: createInnerSweepMaterial(
        Cesium.Color.fromCssColorString(config.innerSweepColor),
        {
          sweepColor: Cesium.Color.fromCssColorString(config.innerSweepColor),
          sweepPhase: this._innerSweepPhase,
          sweepEnabled: config.innerSweepEnabled ? 1 : 0,
        },
        config.innerSweepLineWidth,
      ),
      innerMask: createOutlineMaterial(this.innerMaskFaceColor(config)),
      outerMask: createOutlineMaterial(Cesium.Color.fromCssColorString(config.outerMaskColor)),
    };
    this.syncSweepState(config);

    // 1. 外扩缓冲：带洞顶面与遮挡体的共用输入
    let bufferedOuter: geo.BoundaryFeature | null = null;
    if (config.bufferMeters > 0) {
      try {
        bufferedOuter = geo.bufferFeature(baseFeature, config.bufferMeters);
      } catch (err) {
        console.warn('[cesium-boundary-25d] buffer computation failed:', err);
      }
    }

    // 2. 底面南向偏移 + 遮挡差集 + 底边线
    if (config.southOffsetDegrees > 0) {
      const lonShift = config.southOffsetDegrees * LON_LAT_SHIFT_RATIO;
      const shiftedFeature = geo.shiftFeature(baseFeature, lonShift, -config.southOffsetDegrees);
      let bottomFeature: geo.BoundaryFeature | null = shiftedFeature;
      if (config.clipOcclusion) {
        const occluder = bufferedOuter ?? baseFeature;
        bottomFeature = this.differenceWithFallback(shiftedFeature, occluder, baseFeature);
      }
      if (bottomFeature) {
        bottomShape = bottomFeature;
        this.addFeaturePolys(bottomFeature, BOTTOM_FACE_HEIGHT_M, this._materials.bottom, false, 'bottom');
        this._bottomOutlineFeature = bottomFeature;
        this._bottomOutlinePrimitives = this.addFeatureOutlines(
          bottomFeature,
          BOTTOM_EDGE_HEIGHT_M,
          this._materials.bottomEdge,
          config.bottomOutlineWidthPixels,
          'bottom',
        );
      }
    }

    // 3. 内部遮罩（面常驻；显隐与颜色由材质 uniform 控制）
    this.addFeaturePolys(baseFeature, INNER_MASK_HEIGHT_M, this._materials.innerMask, true);

    // 3.5 区域内部扫光面（贴地透明扫光带）
    this.addFeaturePolys(baseFeature, INNER_SWEEP_HEIGHT_M, this._materials.innerSweep, true);

    // 4. 上层带洞顶面 + 伪墙体（单层坐标偏移面模拟）
    if (config.bufferMeters > 0 && bufferedOuter) {
      try {
        const diffRing = geo.differenceFeature(bufferedOuter, baseFeature);
        if (diffRing && diffRing.geometry) {
          topShape = diffRing;
          if (config.wallThicknessDegrees > 0) {
            const wallLatShift = config.wallThicknessDegrees * WALL_LAYER_RATIO;
            const wallLonShift = wallLatShift * LON_LAT_SHIFT_RATIO;
            const shiftedBuffer = geo.shiftFeature(bufferedOuter, wallLonShift, -wallLatShift);
            const wallFeature = geo.differenceFeature(shiftedBuffer, bufferedOuter);
            if (wallFeature && wallFeature.geometry) {
              wallShape = shiftedBuffer;
              this.addFeaturePolys(wallFeature, topZ, this._materials.wall, false, 'wall');
            }
          }

          this.addFeaturePolys(diffRing, topZ, this._materials.top, false, 'top');
        }
      } catch (err) {
        console.warn('[cesium-boundary-25d] top-face buffer/difference failed:', err);
      }
    }

    // 4.5 外部遮罩（世界矩形 − 三形状外轮廓并集）
    if (config.showOuterMask) {
      try {
        const mask = this.buildOuterMaskFeature([topShape, wallShape, bottomShape]);
        if (mask) this.addFeaturePolys(mask, OUTER_MASK_HEIGHT_M, this._materials.outerMask, true);
      } catch (err) {
        console.warn('[cesium-boundary-25d] outer mask computation failed:', err);
      }
    }

    // 5. 顶部内轮廓亮线
    this._topOutlinePrimitives = this.addFeatureOutlines(
      baseFeature,
      topZ + TOP_OUTLINE_HEIGHT_OFFSET_M,
      this._materials.topOutline,
      config.topOutlineWidthPixels,
      'top',
    );
  }

  /** 环 → Cartesian3[]（高度统一） */
  private ringToCartesians(ringCoords: number[][], height: number): Cesium.Cartesian3[] {
    const flat: number[] = [];
    for (const coordinate of ringCoords) {
      flat.push(coordinate[0], coordinate[1], height);
    }
    return Cesium.Cartesian3.fromDegreesArrayHeights(flat);
  }

  /** 单多边形带洞平面图元 */
  private createFlatPolygonPrimitive(
    outerCoords: number[][],
    holeCoordArrays: number[][][],
    height: number,
    material: Cesium.Material,
    translucent: boolean,
  ): Cesium.Primitive | null {
    if (!outerCoords || outerCoords.length < 4) return null;
    const holes = (holeCoordArrays ?? [])
      .filter((hole) => hole && hole.length >= 4)
      .map((hole) => new Cesium.PolygonHierarchy(this.ringToCartesians(hole, height)));
    const geometry = new Cesium.PolygonGeometry({
      polygonHierarchy: new Cesium.PolygonHierarchy(this.ringToCartesians(outerCoords, height), holes),
      height,
      vertexFormat: Cesium.MaterialAppearance.MaterialSupport.ALL.vertexFormat,
    });
    return new Cesium.Primitive({
      geometryInstances: new Cesium.GeometryInstance({ geometry }),
      appearance: new Cesium.MaterialAppearance({ material, translucent, closed: false }),
      asynchronous: false,
    });
  }

  /** 登记图层图元：按当前显隐状态设置 show */
  private registerLayerPrimitive(layer: BoundaryLayerId, primitive: Cesium.Primitive): void {
    primitive.show = this._layerVisible[layer];
    this._layerPrimitives[layer].push(primitive);
  }

  /** 逐多边形添加平面图元 */
  private addFeaturePolys(
    feature: geo.BoundaryFeature,
    height: number,
    material: Cesium.Material,
    translucent: boolean,
    layer?: BoundaryLayerId,
  ): void {
    if (!feature || !feature.geometry) return;
    for (const polyCoords of geo.featurePolygons(feature)) {
      if (!polyCoords || !polyCoords[0]) continue;
      const primitive = this.createFlatPolygonPrimitive(
        polyCoords[0],
        polyCoords.slice(1),
        height,
        material,
        translucent,
      );
      if (primitive) {
        this._scene.primitives.add(primitive);
        this._primitives.push(primitive);
        if (layer) this.registerLayerPrimitive(layer, primitive);
      }
    }
  }

  /** 逐多边形外环添加轮廓线 */
  private addFeatureOutlines(
    feature: geo.BoundaryFeature,
    height: number,
    material: Cesium.Material,
    width: number,
    layer?: BoundaryLayerId,
  ): Cesium.Primitive[] {
    const created: Cesium.Primitive[] = [];
    if (!feature || !feature.geometry) return created;
    for (const polyCoords of geo.featurePolygons(feature)) {
      if (!polyCoords || !polyCoords[0] || polyCoords[0].length < 2) continue;
      const primitive = new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: new Cesium.PolylineGeometry({
            positions: this.ringToCartesians(polyCoords[0], height),
            width,
          }),
        }),
        appearance: new Cesium.PolylineMaterialAppearance({ material }),
        asynchronous: false,
      });
      this._scene.primitives.add(primitive);
      this._primitives.push(primitive);
      if (layer) this.registerLayerPrimitive(layer, primitive);
      created.push(primitive);
    }
    return created;
  }
}
