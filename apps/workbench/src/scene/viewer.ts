import * as Cesium from 'cesium';
import { DataVSource, BoundaryRenderer, type NormalizedBoundary, type EffectConfig } from 'cesium-boundary-25d';
import { state, setParam } from '../state/effect-store';

let viewer: Cesium.Viewer | null = null;
let renderer: BoundaryRenderer | null = null;
let currentBoundary: NormalizedBoundary | null = null;
// DataV API 在 GitHub Pages 域名下返回 403，改用本地打包的边界数据
const source = new DataVSource({ baseUrl: './data/' });

/** 初始化 Cesium Viewer + 渲染器（不依赖 Ion token：底图用 ArcGIS 影像，无地形） */
export async function initScene(container: HTMLElement): Promise<Cesium.Viewer> {
  viewer = new Cesium.Viewer(container, {
    baseLayer: false,
    terrain: undefined,
    animation: false,
    timeline: false,
    fullscreenButton: false,
    geocoder: false,
    homeButton: false,
    navigationHelpButton: false,
    sceneModePicker: false,
    baseLayerPicker: false,
    infoBox: false,
    selectionIndicator: false,
  });

  // 纯净影像底图（让边界效果成为主角）
  viewer.imageryLayers.addImageryProvider(
    await Cesium.ArcGisMapServerImageryProvider.fromUrl(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer',
    ),
  );

  renderer = new BoundaryRenderer(viewer.scene);

  // 容器尺寸在挂载时可能尚未就绪，强制 resize 并监听后续变化
  viewer.resize();
  const ro = new ResizeObserver(() => viewer?.resize());
  ro.observe(container);

  return viewer;
}

/** 应用 / 更新配置（增量） */
export function applyConfig(patch: Partial<EffectConfig>): void {
  if (!renderer || !currentBoundary) return;
  try {
    renderer.updateParams(patch);
  } catch (err) {
    // 非法 patch 已由 store 校验拦截，此处仅防御
    console.warn('[workbench] updateParams failed:', err);
  }
}

/** 全量重建（切换区划时） */
export function renderBoundary(boundary: NormalizedBoundary, config: EffectConfig): void {
  if (!renderer) return;
  currentBoundary = boundary;
  renderer.create(boundary, config);
  state.boundaryName = boundary.name ?? '';
  state.boundaryAdcode = boundary.adcode ?? '';
}

/** 设置图层显隐 */
export function applyLayerVisible(layer: 'top' | 'wall' | 'bottom', visible: boolean): void {
  renderer?.setLayerVisible(layer, visible);
}

/** 销毁 */
export function destroyScene(): void {
  renderer?.destroy();
  viewer?.destroy();
  renderer = null;
  viewer = null;
  currentBoundary = null;
}

/** 加载区划边界并渲染 */
export async function loadAndRender(adcode: string): Promise<void> {
  state.region.loading = true;
  state.region.error = null;
  try {
    const boundary = await source.load(adcode);
    renderBoundary(boundary, state.config);
    flyToBoundary(boundary, state.config);
  } catch (err) {
    state.region.error = (err as Error).message;
  } finally {
    state.region.loading = false;
  }
}

/** 加载下级节点 */
export async function loadNodes(parentAdcode: string) {
  return source.loadNodes(parentAdcode);
}

/** 相机定位到边界（补偿渲染视觉偏移：中心向南偏移、留足高度余量） */
function flyToBoundary(boundary: NormalizedBoundary, config: EffectConfig): void {
  if (!viewer) return;
  // 计算包围盒
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const polygon of boundary.polygons) {
    for (const p of polygon.exterior.positions) {
      if (p[0] < minLon) minLon = p[0];
      if (p[0] > maxLon) maxLon = p[0];
      if (p[1] < minLat) minLat = p[1];
      if (p[1] > maxLat) maxLat = p[1];
    }
    for (const hole of polygon.holes) {
      for (const p of hole.positions) {
        if (p[0] < minLon) minLon = p[0];
        if (p[0] > maxLon) maxLon = p[0];
        if (p[1] < minLat) minLat = p[1];
        if (p[1] > maxLat) maxLat = p[1];
      }
    }
  }
  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;
  // 渲染视觉补偿：底面南向偏移 + 缓冲外扩使视觉重心整体偏南，
  // 相机中心向南偏移等量距离，保证区划完整落在视野内
  const latCompensation =
    config.southOffsetDegrees + config.bufferMeters / 111000 + config.wallThicknessDegrees * 0.5;
  const viewCenterLat = centerLat - latCompensation;
  const span = Math.max(maxLon - minLon, maxLat - minLat);
  // 高度留足余量（缓冲外扩 + 抬升 + 斜视角透视），避免区划出界
  const height = Math.max(span * 130000, config.liftHeightMeters * 4 + 150000);
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(centerLon, viewCenterLat, height),
    orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 },
    duration: 1.2,
  });
}

export function getViewer(): Cesium.Viewer | null {
  return viewer;
}
