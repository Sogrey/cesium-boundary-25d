/**
 * GeoJSON → NormalizedBoundary 唯一转换器：
 * 取 properties 的 adcode / name、逐点复制 [lon, lat]、按 shoelace 符号整体反转环序（外环 CCW、洞 CW）。
 * 执行顺序固定「复制 → 坐标转换 → 环序归一」；不 simplify、不去重、不补闭合点。
 */
import { CbvError, type BoundaryRing, type NormalizedBoundary, type NormalizedBoundaryPolygon } from '../config';
import { gcj02ToWgs84 } from './gcj02';

export interface ConvertGeoJsonOptions {
  adcode: string;
  gcj02: boolean;
}

const RING_MIN_POSITIONS = 4;
const LON_LIMIT = 180;
const LAT_LIMIT = 90;

type JsonRecord = Record<string, unknown>;

function fail(adcode: string, detail: string): never {
  throw new CbvError('CBV-420', `Invalid boundary data for adcode '${adcode}': ${detail}.`);
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'string') return value;
  return typeof value;
}

/** feature 选择：adcode 匹配 → 唯一 feature → 否则 CBV-420 */
function selectFeature(features: unknown[], adcode: string): JsonRecord {
  for (const candidate of features) {
    if (!isRecord(candidate)) continue;
    const properties = candidate.properties;
    if (isRecord(properties) && properties.adcode !== undefined && String(properties.adcode) === adcode) {
      return candidate;
    }
  }
  if (features.length === 1) {
    const only = features[0];
    if (isRecord(only)) return only;
  }
  fail(
    adcode,
    `${features.length} feature(s) present but none is usable: no feature matches adcode '${adcode}' and the collection does not contain exactly one feature`,
  );
}

function resolveFeatureGeometry(
  feature: JsonRecord,
  adcode: string,
): { geometry: JsonRecord; properties: JsonRecord | null } {
  const geometry = feature.geometry;
  if (!isRecord(geometry)) {
    fail(adcode, `feature geometry is ${describeType(geometry)}, expected a Polygon or MultiPolygon object`);
  }
  if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') {
    fail(adcode, `geometry type '${describeType(geometry.type)}' is not Polygon or MultiPolygon`);
  }
  const properties = isRecord(feature.properties) ? feature.properties : null;
  return { geometry, properties };
}

/** 根分派：FeatureCollection / Feature / Polygon / MultiPolygon */
function resolveRoot(
  input: unknown,
  adcode: string,
): { geometry: JsonRecord; properties: JsonRecord | null } {
  if (!isRecord(input)) fail(adcode, `root must be a GeoJSON object, got ${describeType(input)}`);
  const root = input;
  if (root.type === 'FeatureCollection') {
    const features = root.features;
    if (!Array.isArray(features)) fail(adcode, 'FeatureCollection.features is not an array');
    if (features.length === 0) fail(adcode, 'FeatureCollection contains no features');
    return resolveFeatureGeometry(selectFeature(features, adcode), adcode);
  }
  if (root.type === 'Feature') return resolveFeatureGeometry(root, adcode);
  if (root.type === 'Polygon' || root.type === 'MultiPolygon') return { geometry: root, properties: null };
  fail(
    adcode,
    `root type '${describeType(root.type)}' is not one of FeatureCollection, Feature, Polygon, MultiPolygon`,
  );
}

/** 读取并全量校验一个环（复制 + 可选 GCJ-02 转换） */
function readRing(
  raw: unknown,
  adcode: string,
  polygonIndex: number,
  ringIndex: number,
  kind: 'exterior' | 'hole',
  gcj02: boolean,
): [number, number][] {
  const label = `polygon ${polygonIndex}, ring ${ringIndex} (${kind})`;
  if (!Array.isArray(raw)) fail(adcode, `${label}: ring is not an array of positions`);
  if (raw.length < RING_MIN_POSITIONS) {
    fail(adcode, `${label}: ring has ${raw.length} positions, minimum is ${RING_MIN_POSITIONS}`);
  }
  const positions: [number, number][] = [];
  for (let index = 0; index < raw.length; index++) {
    const position = raw[index];
    if (!Array.isArray(position) || position.length < 2) {
      fail(adcode, `${label}: position ${index} is not a [lon, lat] pair`);
    }
    const lon = position[0];
    const lat = position[1];
    if (typeof lon !== 'number' || typeof lat !== 'number' || !Number.isFinite(lon) || !Number.isFinite(lat)) {
      fail(adcode, `${label}: position ${index} is not a finite [lon, lat] pair`);
    }
    if (Math.abs(lon) > LON_LIMIT || Math.abs(lat) > LAT_LIMIT) {
      fail(adcode, `${label}: position ${index} is out of range (lon ${lon}, lat ${lat})`);
    }
    positions.push([lon, lat]);
  }
  const first = positions[0];
  const last = positions[positions.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    fail(adcode, `${label}: ring is not closed (first and last positions differ)`);
  }
  if (gcj02) {
    for (let index = 0; index < positions.length; index++) {
      const [lon, lat] = positions[index];
      positions[index] = gcj02ToWgs84(lon, lat, {
        adcode,
        label: `${label}, position ${index}`,
        firstPosition: first,
      });
    }
  }
  return positions;
}

/** shoelace 有符号面积（>0 为 CCW，即 RFC 7946 外环方向） */
function signedArea(positions: readonly (readonly [number, number])[]): number {
  let sum = 0;
  for (let index = 0; index < positions.length; index++) {
    const current = positions[index];
    const next = positions[(index + 1) % positions.length];
    sum += current[0] * next[1] - next[0] * current[1];
  }
  return sum / 2;
}

/** 环序归一：外环须 > 0（CCW）、洞须 < 0（CW），不符则整体反转 */
function normalizeWinding(
  positions: [number, number][],
  isExterior: boolean,
): BoundaryRing {
  const area = signedArea(positions);
  const needsReverse = isExterior ? area < 0 : area > 0;
  if (!needsReverse) return { positions };
  return { positions: [...positions].reverse() };
}

/** 唯一转换器 */
export function convertGeoJson(input: unknown, options: ConvertGeoJsonOptions): NormalizedBoundary {
  const adcode = String(options.adcode);

  const { geometry, properties } = resolveRoot(input, adcode);
  const coordinates = geometry.coordinates;
  if (!Array.isArray(coordinates)) fail(adcode, 'geometry.coordinates is not an array');

  const polygonGroups: unknown[] = geometry.type === 'Polygon' ? [coordinates] : coordinates;
  if (polygonGroups.length === 0) fail(adcode, 'geometry contains no polygons');

  const polygons: NormalizedBoundaryPolygon[] = [];
  for (let polygonIndex = 0; polygonIndex < polygonGroups.length; polygonIndex++) {
    const rings = polygonGroups[polygonIndex];
    if (!Array.isArray(rings)) fail(adcode, `polygon ${polygonIndex}: ring group is not an array`);
    if (rings.length === 0) fail(adcode, `polygon ${polygonIndex}: missing exterior ring`);

    const exteriorPositions = readRing(rings[0], adcode, polygonIndex, 0, 'exterior', options.gcj02);
    const exterior = normalizeWinding(exteriorPositions, true);

    const holes: BoundaryRing[] = [];
    for (let ringIndex = 1; ringIndex < rings.length; ringIndex++) {
      const holePositions = readRing(rings[ringIndex], adcode, polygonIndex, ringIndex, 'hole', options.gcj02);
      holes.push(normalizeWinding(holePositions, false));
    }

    polygons.push({ exterior, holes });
  }

  const name = properties && typeof properties.name === 'string' && properties.name.length > 0
    ? properties.name
    : undefined;
  return { adcode, ...(name === undefined ? {} : { name }), polygons };
}
