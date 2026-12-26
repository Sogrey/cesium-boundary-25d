/**
 * 自定义 GeoJSON 数据源：内存数据，不发起网络请求。
 * 与 DataVSource 共用转换器（形状校验 / GCJ-02 / 环序归一一致）。
 */
import { CbvError, type NormalizedBoundary } from '../config';
import {
  type BoundaryNode,
  type BoundarySource,
  type BoundarySourceOptions,
  type LoadOptions,
} from './boundary-source';
import { convertGeoJson } from './convert';

const ADCODE_PATTERN = /^\d{6}$/;

export interface GeoJsonSourceOptions extends BoundarySourceOptions {
  /** adcode → 原始 GeoJSON 映射 */
  entries: Readonly<Record<string, unknown>>;
  /** 节点表（供 loadNodes）；缺省时 loadNodes 以 CBV-203 拒绝 */
  nodes?: readonly BoundaryNode[];
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function createAbortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function readGeoPropertiesAdcode(geo: unknown): string | null {
  if (!isRecord(geo)) return null;
  let feature: JsonRecord | null = null;
  if (geo.type === 'FeatureCollection') {
    const features = geo.features;
    if (Array.isArray(features) && features.length > 0 && isRecord(features[0])) feature = features[0];
  } else if (geo.type === 'Feature') {
    feature = geo;
  }
  if (feature === null) return null;
  const properties = feature.properties;
  if (!isRecord(properties)) return null;
  const raw = properties.adcode;
  if (raw === undefined || raw === null) return null;
  const adcode = String(raw);
  return adcode.length > 0 ? adcode : null;
}

function resolveEntryAdcode(geo: unknown, explicitAdcode: string | undefined): string {
  if (explicitAdcode !== undefined && explicitAdcode.trim().length > 0) return String(explicitAdcode);
  const derived = readGeoPropertiesAdcode(geo);
  if (derived === null) {
    throw new CbvError(
      'CBV-202',
      'GeoJsonSource.fromGeoJson needs an adcode: pass options.adcode or provide properties.adcode.',
    );
  }
  return derived;
}

export class GeoJsonSource implements BoundarySource {
  readonly id = 'geojson' as const;
  readonly gcj02: boolean;

  private readonly _entries: ReadonlyMap<string, unknown>;
  private readonly _nodes: readonly BoundaryNode[] | undefined;

  constructor(options: GeoJsonSourceOptions) {
    this.gcj02 = options.gcj02 === true;
    this._entries = new Map(Object.entries(options.entries ?? {}));
    this._nodes = options.nodes;
  }

  /** 单份 GeoJSON 的便捷构造 */
  static fromGeoJson(
    geo: unknown,
    options: { adcode?: string } & BoundarySourceOptions = {},
  ): GeoJsonSource {
    return new GeoJsonSource({
      entries: { [resolveEntryAdcode(geo, options.adcode)]: geo },
      gcj02: options.gcj02,
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
    });
  }

  /** 取该 adcode 的规范化边界 */
  async load(adcode: string, options: LoadOptions = {}): Promise<NormalizedBoundary> {
    const adcodeKey = String(adcode);
    if (options.signal !== undefined && options.signal.aborted) throw createAbortError();
    if (!ADCODE_PATTERN.test(adcodeKey)) {
      throw new CbvError(
        'CBV-202',
        `No boundary data for adcode '${adcodeKey}': adcode must match ^\\d{6}$.`,
      );
    }
    if (!this._entries.has(adcodeKey)) {
      throw new CbvError(
        'CBV-202',
        `No boundary data for adcode '${adcodeKey}': GeoJsonSource has no entry registered for this adcode ` +
          `(registered: ${[...this._entries.keys()].join(', ') || 'none'}).`,
      );
    }
    return convertGeoJson(this._entries.get(adcodeKey), {
      adcode: adcodeKey,
      gcj02: this.gcj02,
    });
  }

  /** 取下级节点（按 parentAdcode 过滤；未登记节点表以 CBV-203 拒绝） */
  async loadNodes(parentAdcode: string, options: LoadOptions = {}): Promise<BoundaryNode[]> {
    const parentKey = String(parentAdcode);
    if (options.signal !== undefined && options.signal.aborted) throw createAbortError();
    if (this._nodes === undefined) {
      throw new CbvError(
        'CBV-203',
        `GeoJsonSource does not support district nodes: no nodes table was registered, ` +
          `so loadNodes('${parentKey}') is unavailable.`,
      );
    }
    if (!ADCODE_PATTERN.test(parentKey)) {
      throw new CbvError(
        'CBV-202',
        `No district nodes for adcode '${parentKey}': adcode must match ^\\d{6}$.`,
      );
    }
    return this._nodes
      .filter((node) => node.parentAdcode === parentKey)
      .map((node) => ({ ...node }));
  }
}
