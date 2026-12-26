/**
 * GCJ-02 ↔ WGS-84 坐标换算（公开标准公式 + 不动点迭代反算）。
 * 适用域（经度 73–136、纬度 3–54）外一律拒绝（CBV-302），不静默外推。
 */
import { CbvError } from '../config';

export const GCJ02_DOMAIN = {
  lonMin: 73,
  lonMax: 136,
  latMin: 3,
  latMax: 54,
} as const;

export const GCJ02_MAX_ITERATIONS = 10;
export const GCJ02_TOLERANCE_DEGREES = 1e-6;

const KRASOVSKY_A = 6378245.0;
const KRASOVSKY_EE = 0.00669342162296594323;
const PI = Math.PI;

export interface Gcj02ConversionContext {
  adcode: string;
  label: string;
  firstPosition: readonly [number, number];
}

export function isWithinGcj02Domain(lon: number, lat: number): boolean {
  return (
    lon >= GCJ02_DOMAIN.lonMin &&
    lon <= GCJ02_DOMAIN.lonMax &&
    lat >= GCJ02_DOMAIN.latMin &&
    lat <= GCJ02_DOMAIN.latMax
  );
}

function transformLat(x: number, y: number): number {
  let ret =
    -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320.0 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLon(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

function gcj02Offset(lon: number, lat: number): [number, number] {
  let dLat = transformLat(lon - 105.0, lat - 35.0);
  let dLon = transformLon(lon - 105.0, lat - 35.0);

  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - KRASOVSKY_EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);

  dLat = (dLat * 180.0) / (((KRASOVSKY_A * (1 - KRASOVSKY_EE)) / (magic * sqrtMagic)) * PI);
  dLon = (dLon * 180.0) / ((KRASOVSKY_A / sqrtMagic) * Math.cos(radLat) * PI);
  return [dLon, dLat];
}

/** 正算：WGS-84 → GCJ-02 */
export function wgs84ToGcj02(lon: number, lat: number): [number, number] {
  const [dLon, dLat] = gcj02Offset(lon, lat);
  return [lon + dLon, lat + dLat];
}

function formatPosition(position: readonly [number, number]): string {
  return `(${position[0]}, ${position[1]})`;
}

/** 反算：GCJ-02 → WGS-84（不动点迭代；域外/不收敛抛 CBV-302） */
export function gcj02ToWgs84(
  lon: number,
  lat: number,
  context: Gcj02ConversionContext,
): [number, number] {
  if (!isWithinGcj02Domain(lon, lat)) {
    throw new CbvError(
      'CBV-302',
      `GCJ-02 coordinate conversion failed for adcode '${context.adcode}': ${context.label} ` +
        `(${lon}, ${lat}) is outside the applicability domain ` +
        `(lon ${GCJ02_DOMAIN.lonMin}-${GCJ02_DOMAIN.lonMax}, lat ${GCJ02_DOMAIN.latMin}-${GCJ02_DOMAIN.latMax}); ` +
        `first position of this ring is ${formatPosition(context.firstPosition)}.`,
    );
  }

  let wgsLon = lon;
  let wgsLat = lat;
  for (let iteration = 1; iteration <= GCJ02_MAX_ITERATIONS; iteration++) {
    const [forwardLon, forwardLat] = wgs84ToGcj02(wgsLon, wgsLat);
    const residualLon = forwardLon - lon;
    const residualLat = forwardLat - lat;
    wgsLon -= residualLon;
    wgsLat -= residualLat;
    if (Math.max(Math.abs(residualLon), Math.abs(residualLat)) < GCJ02_TOLERANCE_DEGREES) {
      return [wgsLon, wgsLat];
    }
  }

  throw new CbvError(
    'CBV-302',
    `GCJ-02 coordinate conversion failed for adcode '${context.adcode}': ${context.label} (${lon}, ${lat}) ` +
      `did not converge within ${GCJ02_MAX_ITERATIONS} iterations ` +
      `(tolerance ${GCJ02_TOLERANCE_DEGREES} degrees); ` +
      `first position of this ring is ${formatPosition(context.firstPosition)}.`,
  );
}
