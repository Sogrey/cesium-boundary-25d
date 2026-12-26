/**
 * 纯函数几何管线：输入 NormalizedBoundary，产出 GeoJSON Feature 与派生几何。
 * 顶点保真：派生几何逐点保留输入顶点。
 */
import buffer from '@turf/buffer';
import difference from '@turf/difference';
import { CbvError } from '../config';
import type { NormalizedBoundary } from '../config';

export type GeoRing = number[][];
export type GeoPolygon = GeoRing[];

export interface BoundaryFeature {
  type: 'Feature';
  properties: { name?: string; adcode?: string };
  geometry:
    | { type: 'Polygon'; coordinates: GeoPolygon }
    | { type: 'MultiPolygon'; coordinates: GeoPolygon[] }
    | null;
}

type TurfPolygonFeature = Parameters<typeof buffer>[0];
const asTurf = (feature: BoundaryFeature): TurfPolygonFeature => feature as unknown as TurfPolygonFeature;

/** 校验单环：环对象、positions ≥ 4 点、每点为有限数对 */
function assertValidRing(ring: unknown, where: string): void {
  if (ring === null || typeof ring !== 'object') {
    throw new CbvError('CBV-420', `Boundary data shape is invalid: ${where} must be a ring object with a positions array.`);
  }
  const positions = (ring as { positions?: unknown }).positions;
  if (!Array.isArray(positions) || positions.length < 4) {
    throw new CbvError('CBV-420', `Boundary data shape is invalid: ${where} must carry at least 4 positions.`);
  }
  positions.forEach((position: unknown, index: number) => {
    if (
      !Array.isArray(position) ||
      position.length !== 2 ||
      typeof position[0] !== 'number' ||
      typeof position[1] !== 'number' ||
      !Number.isFinite(position[0]) ||
      !Number.isFinite(position[1])
    ) {
      throw new CbvError(
        'CBV-420',
        `Boundary data shape is invalid: ${where}.positions[${index}] must be a [lon, lat] pair of finite numbers.`,
      );
    }
  });
}

/** create 入口的最小形状守卫（CBV-420） */
export function validateNormalizedBoundaryShape(boundary: NormalizedBoundary): void {
  if (boundary === null || typeof boundary !== 'object' || !Array.isArray((boundary as { polygons?: unknown }).polygons)) {
    throw new CbvError('CBV-420', 'Boundary data shape is invalid: polygons must be a non-empty array of polygon objects.');
  }
  const polygons = (boundary as unknown as { polygons: unknown[] }).polygons;
  if (polygons.length === 0) {
    throw new CbvError('CBV-420', 'Boundary data shape is invalid: polygons must be a non-empty array of polygon objects.');
  }
  polygons.forEach((polygon: unknown, polygonIndex: number) => {
    if (polygon === null || typeof polygon !== 'object') {
      throw new CbvError('CBV-420', `Boundary data shape is invalid: polygons[${polygonIndex}] must be an object.`);
    }
    assertValidRing((polygon as { exterior?: unknown }).exterior, `polygons[${polygonIndex}].exterior`);
    const holes = (polygon as { holes?: unknown }).holes;
    if (!Array.isArray(holes)) {
      throw new CbvError(
        'CBV-420',
        `Boundary data shape is invalid: polygons[${polygonIndex}].holes must be an array of rings (use an empty array when the polygon has no hole; an omitted holes field is not accepted).`,
      );
    }
    holes.forEach((hole: unknown, holeIndex: number) => {
      assertValidRing(hole, `polygons[${polygonIndex}].holes[${holeIndex}]`);
    });
  });
}

/** 复制单环（不改调用方数据） */
function copyRing(ring: { positions: [number, number][] }): GeoRing {
  return ring.positions.map(([lon, lat]) => [lon, lat]);
}

/** NormalizedBoundary → GeoJSON Feature（单多边形无洞输出 Polygon，否则 MultiPolygon；顶点逐点一致） */
export function normalizedBoundaryToFeature(boundary: NormalizedBoundary): BoundaryFeature {
  const polygons: GeoPolygon[] = boundary.polygons.map((polygon) => {
    const rings: GeoPolygon = [copyRing(polygon.exterior)];
    for (const hole of polygon.holes) rings.push(copyRing(hole));
    return rings;
  });
  const properties = { name: boundary.name, adcode: boundary.adcode };
  if (polygons.length === 1 && polygons[0].length === 1) {
    return { type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: polygons[0] } };
  }
  return { type: 'Feature', properties, geometry: { type: 'MultiPolygon', coordinates: polygons } };
}

/** @turf/buffer 外扩（宽度 ≤ 0 返回 null） */
export function bufferFeature(feature: BoundaryFeature, bufferMeters: number): BoundaryFeature | null {
  if (bufferMeters <= 0) return null;
  const buffered = buffer(asTurf(feature), bufferMeters, { units: 'meters' });
  return (buffered ?? null) as unknown as BoundaryFeature | null;
}

/** @turf/difference 差集（turf 7 接收单个 FeatureCollection；剩余为空返回 null） */
export function differenceFeature(subject: BoundaryFeature, clipper: BoundaryFeature): BoundaryFeature | null {
  type TurfPolygonCollection = Parameters<typeof difference>[0];
  const collection = {
    type: 'FeatureCollection',
    features: [subject, clipper],
  } as unknown as TurfPolygonCollection;
  const result = difference(collection);
  return (result ?? null) as unknown as BoundaryFeature | null;
}

/** 经纬度平移（深拷贝 + 平移，不改输入，含洞环同步平移） */
export function shiftFeature(
  feature: BoundaryFeature,
  lonShiftDegrees: number,
  latShiftDegrees: number,
): BoundaryFeature {
  const shiftRing = (ring: GeoRing): GeoRing => ring.map(([lon, lat]) => [lon + lonShiftDegrees, lat + latShiftDegrees]);
  const shiftPolygon = (polygon: GeoPolygon): GeoPolygon => polygon.map(shiftRing);
  if (feature.geometry?.type === 'Polygon') {
    return { ...feature, geometry: { type: 'Polygon', coordinates: shiftPolygon(feature.geometry.coordinates) } };
  }
  if (feature.geometry?.type === 'MultiPolygon') {
    return { ...feature, geometry: { type: 'MultiPolygon', coordinates: feature.geometry.coordinates.map(shiftPolygon) } };
  }
  return { ...feature };
}

/** 展开为多边形列表：Polygon 与 MultiPolygon 统一迭代 */
export function featurePolygons(feature: BoundaryFeature): GeoPolygon[] {
  if (!feature.geometry) return [];
  return feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
}
