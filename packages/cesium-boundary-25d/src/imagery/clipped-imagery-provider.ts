/**
 * 区域内影像裁剪 provider：
 * UrlTemplateImageryProvider（ArcGIS World_Imagery）实例重写 requestImage：
 * 1. @turf/bbox 快速剔除（区域外瓦片返回 1×1 空瓦片，保持宿主底图）；
 * 2. @turf/bboxClip 将多边形裁剪到瓦片范围（异常兜底用原始环）；
 * 3. 2D canvas evenodd 环填充（带洞边界：洞内不呈现影像）；
 * 4. ImageBitmap flipY 翻回正向后绘制。
 */
import bbox from '@turf/bbox';
import bboxClip from '@turf/bbox-clip';
import * as Cesium from 'cesium';
import type { BoundaryFeature, GeoPolygon } from '../geometry';

const IMAGERY_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const IMAGERY_MAXIMUM_LEVEL = 18;

/** Web Mercator 纬度极限（弧度） */
const WEB_MERCATOR_MAX_LAT_RAD = 1.4844222297453322;

let emptyTileCanvas: HTMLCanvasElement | null = null;
function getEmptyTileCanvas(): HTMLCanvasElement {
  if (emptyTileCanvas === null) {
    emptyTileCanvas = document.createElement('canvas');
    emptyTileCanvas.width = 1;
    emptyTileCanvas.height = 1;
  }
  return emptyTileCanvas;
}

/** Web Mercator Y（钳制 ±85.05°） */
function mercY(latRad: number): number {
  const clamped = Math.max(-WEB_MERCATOR_MAX_LAT_RAD, Math.min(WEB_MERCATOR_MAX_LAT_RAD, latRad));
  return Math.log(Math.tan(Math.PI / 4 + clamped / 2));
}

type TurfGeoJson = Parameters<typeof bbox>[0];
type TurfClipFeature = Parameters<typeof bboxClip>[0];
const asTurf = (feature: BoundaryFeature): TurfClipFeature => feature as unknown as TurfClipFeature;

type ClippedGeometry =
  | { type: 'Polygon'; coordinates: GeoPolygon }
  | { type: 'MultiPolygon'; coordinates: GeoPolygon[] }
  | { type: 'LineString' | 'MultiLineString' };

/** 将裁剪源裁剪到瓦片包围盒，返回瓦片内多边形环组列表；无有效面交叠返回 null */
function clipToTileBbox(
  clipSource: BoundaryFeature,
  tileBbox: [number, number, number, number],
): GeoPolygon[] | null {
  try {
    const clipped = bboxClip(asTurf(clipSource), tileBbox) as unknown as { geometry: ClippedGeometry | null };
    const geometry = clipped.geometry;
    if (!geometry) return null;
    if (geometry.type === 'Polygon') {
      return geometry.coordinates.length > 0 && geometry.coordinates[0].length >= 4
        ? [geometry.coordinates]
        : null;
    }
    if (geometry.type === 'MultiPolygon') {
      const valid = geometry.coordinates.filter((polygon) => polygon && polygon[0] && polygon[0].length >= 4);
      return valid.length > 0 ? valid : null;
    }
    return null;
  } catch {
    const geometry = clipSource.geometry;
    if (!geometry) return null;
    return geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  }
}

/** 创建按边界裁剪的卫星影像 provider */
export function createClippedImageryProvider(feature: BoundaryFeature): Cesium.UrlTemplateImageryProvider {
  const provider = new Cesium.UrlTemplateImageryProvider({
    url: IMAGERY_URL,
    maximumLevel: IMAGERY_MAXIMUM_LEVEL,
  });

  const clipSource = feature;
  const [minLon, minLat, maxLon, maxLat] = bbox(clipSource as unknown as TurfGeoJson);
  const originalRequestImage = provider.requestImage.bind(provider);

  provider.requestImage = (
    x: number,
    y: number,
    level: number,
    request?: Cesium.Request,
  ): Promise<Cesium.ImageryTypes> | undefined => {
    const rect = provider.tilingScheme.tileXYToRectangle(x, y, level);
    const wDeg = Cesium.Math.toDegrees(rect.west);
    const sDeg = Cesium.Math.toDegrees(rect.south);
    const eDeg = Cesium.Math.toDegrees(rect.east);
    const nDeg = Cesium.Math.toDegrees(rect.north);

    // 1. 包围盒快速剔除
    if (eDeg < minLon || wDeg > maxLon || nDeg < minLat || sDeg > maxLat) {
      return Promise.resolve(getEmptyTileCanvas());
    }

    // 2. bboxClip 逐瓦片裁剪
    const tilePolys = clipToTileBbox(clipSource, [wDeg, sDeg, eDeg, nDeg]);
    if (!tilePolys) {
      return Promise.resolve(getEmptyTileCanvas());
    }

    const promise = originalRequestImage(x, y, level, request);
    if (!promise) return undefined;

    return promise.then((img) => {
      if (!img) return getEmptyTileCanvas();
      const w = img.width || 256;
      const h = img.height || 256;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return getEmptyTileCanvas();
      ctx.clearRect(0, 0, w, h);

      const lonSpan = rect.east - rect.west;
      const yNorth = mercY(rect.north);
      const ySouth = mercY(rect.south);
      const ySpan = yNorth - ySouth;

      // evenodd：外环内呈现影像、洞内不呈现、邻接多边形互不干扰
      ctx.save();
      ctx.beginPath();
      for (const tilePoly of tilePolys) {
        for (const ring of tilePoly) {
          for (let i = 0; i < ring.length; i++) {
            const px = ((Cesium.Math.toRadians(ring[i][0]) - rect.west) / lonSpan) * w;
            const py = ((yNorth - mercY(Cesium.Math.toRadians(ring[i][1]))) / ySpan) * h;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
        }
      }
      ctx.clip('evenodd');
      // Cesium 经 createImageBitmap(..., { imageOrientation: 'flipY' }) 解码瓦片，绘制前翻回正向
      if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) {
        ctx.translate(0, h);
        ctx.scale(1, -1);
      }
      ctx.drawImage(img, 0, 0, w, h);
      ctx.restore();
      return canvas;
    });
  };

  return provider;
}
