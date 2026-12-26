/**
 * DataV 行政区划数据源（默认实现）。
 * 取数顺序：{adcode}.json（高精度）→ 失败降级 {adcode}_full.json 只取自身 feature。
 * loadNodes 只请求 {parentAdcode}_full.json；404 探单文件区分「叶节点」与「不存在」。
 */
import { CbvError, type NormalizedBoundary } from '../config';
import { SourceCache } from './cache';
import {
  type BoundaryLevel,
  type BoundaryNode,
  type BoundarySource,
  type BoundarySourceOptions,
  type LoadOptions,
} from './boundary-source';
import { convertGeoJson } from './convert';

const DATAV_DEFAULT_BASE_URL = 'https://geo.datav.aliyun.com/areas_v3/bound/';
const DATAV_DEFAULT_TIMEOUT_MS = 10000;
const ADCODE_PATTERN = /^\d{6}$/;
const BOUNDARY_LEVELS: readonly BoundaryLevel[] = ['country', 'province', 'city', 'district'];
const COUNTRY_ADCODE = '100000';

export interface DataVSourceOptions extends BoundarySourceOptions {
  /** 端点前缀，默认 DataV；可指向自建代理 / 缓存 */
  baseUrl?: string;
}

type PayloadFailureKind = 'not-found' | 'timeout' | 'network' | 'http' | 'parse';

class PayloadFetchError extends Error {
  readonly kind: PayloadFailureKind;

  constructor(kind: PayloadFailureKind, message: string) {
    super(message);
    this.name = 'PayloadFetchError';
    this.kind = kind;
  }
}

type FetchOutcome =
  | { ok: true; url: string; payload: unknown }
  | { ok: false; url: string; kind: PayloadFailureKind; reason: string };

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

function createAbortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

/** 把共享在途 Promise 与调用方 signal 赛跑：signal 触发只让本调用方以 AbortError 拒绝 */
function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      signal.removeEventListener('abort', onAbort);
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** 在 _full 载荷里找该 adcode 的自身 feature */
function findSelfFeature(payload: unknown, adcode: string): JsonRecord | null {
  if (!isRecord(payload)) return null;
  if (payload.type === 'Feature') {
    const properties = payload.properties;
    if (isRecord(properties) && properties.adcode !== undefined && String(properties.adcode) === adcode) {
      return payload;
    }
    return null;
  }
  if (payload.type === 'FeatureCollection' && Array.isArray(payload.features)) {
    for (const feature of payload.features) {
      if (!isRecord(feature)) continue;
      const properties = feature.properties;
      if (isRecord(properties) && properties.adcode !== undefined && String(properties.adcode) === adcode) {
        return feature;
      }
    }
  }
  return null;
}

/** 两侧都不可用时的码位选择 */
function unavailableCode(kinds: readonly PayloadFailureKind[]): 'CBV-201' | 'CBV-202' | 'CBV-301' {
  const transportKinds: readonly PayloadFailureKind[] = ['timeout', 'network', 'http'];
  if (kinds.every((kind) => kind === 'not-found')) return 'CBV-202';
  if (kinds.some((kind) => transportKinds.includes(kind))) return 'CBV-201';
  return 'CBV-301';
}

/** adcode 尾码推导级别 */
function deriveLevelFromAdcode(adcode: string): BoundaryLevel {
  if (adcode === COUNTRY_ADCODE) return 'country';
  if (adcode.endsWith('0000')) return 'province';
  if (adcode.endsWith('00')) return 'city';
  return 'district';
}

function readNodeLevel(properties: JsonRecord | null, adcode: string): BoundaryLevel {
  const level = properties?.level;
  if (typeof level === 'string' && (BOUNDARY_LEVELS as readonly string[]).includes(level)) {
    return level as BoundaryLevel;
  }
  return deriveLevelFromAdcode(adcode);
}

function readNodeName(properties: JsonRecord | null, adcode: string): string {
  const name = properties?.name;
  if (typeof name === 'string' && name.trim().length > 0) return name;
  return adcode;
}

function readNodeParentAdcode(properties: JsonRecord | null, fallback: string): string {
  const parent = properties?.parent;
  if (isRecord(parent)) {
    const raw = parent.adcode;
    if (raw !== undefined && raw !== null && String(raw).length > 0) return String(raw);
  }
  return fallback;
}

function readNodeChildrenNum(properties: JsonRecord | null): number {
  const raw = properties?.childrenNum;
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(value) || value < 0) return 0;
  return value;
}

export class DataVSource implements BoundarySource {
  readonly id = 'datav' as const;
  readonly gcj02: boolean;

  private readonly _baseUrl: string;
  private readonly _timeoutMs: number;
  private readonly _fetchImpl: typeof fetch;
  private readonly _cache = new SourceCache();

  constructor(options: DataVSourceOptions = {}) {
    this.gcj02 = options.gcj02 === true;
    const baseUrl = typeof options.baseUrl === 'string' && options.baseUrl.length > 0
      ? options.baseUrl
      : DATAV_DEFAULT_BASE_URL;
    this._baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const timeout = options.timeoutMs ?? DATAV_DEFAULT_TIMEOUT_MS;
    this._timeoutMs = Number.isFinite(timeout) && timeout > 0 ? timeout : 0;
    this._fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  /** 取该 adcode 的规范化边界 */
  async load(adcode: string, options: LoadOptions = {}): Promise<NormalizedBoundary> {
    const adcodeKey = String(adcode);
    if (!ADCODE_PATTERN.test(adcodeKey)) {
      throw new CbvError(
        'CBV-202',
        `No boundary data for adcode '${adcodeKey}': adcode must match ^\\d{6}$.`,
      );
    }
    if (options.signal !== undefined && options.signal.aborted) throw createAbortError();

    const cached = this._cache.getBoundary(adcodeKey, this.gcj02);
    if (cached !== undefined) return cached;

    const selfUrl = this._endpoint(adcodeKey);
    const fullUrl = this._endpoint(`${adcodeKey}_full`);

    // 1. 单文件优先（高精度几何）
    const self = await this._fetchPayload(selfUrl, options.signal);
    if (self.ok) {
      return this._remember(adcodeKey, this._convert(self.payload, adcodeKey));
    }

    // 2. 降级 _full：只取自身 feature
    const full = await this._fetchPayload(fullUrl, options.signal);
    if (!full.ok) {
      throw new CbvError(
        unavailableCode([self.kind, full.kind]),
        `No boundary data for adcode '${adcodeKey}': ${selfUrl} is unavailable (${self.reason}); ` +
          `${fullUrl} is unavailable (${full.reason}).`,
      );
    }
    const selfFeature = findSelfFeature(full.payload, adcodeKey);
    if (selfFeature === null) {
      throw new CbvError(
        'CBV-202',
        `No boundary data for adcode '${adcodeKey}': ${selfUrl} is unavailable (${self.reason}); ` +
          `${fullUrl} is reachable but contains no feature for adcode '${adcodeKey}'.`,
      );
    }
    return this._remember(adcodeKey, this._convert(selfFeature, adcodeKey));
  }

  /** 取该区划的全部下级节点 */
  async loadNodes(parentAdcode: string, options: LoadOptions = {}): Promise<BoundaryNode[]> {
    const adcodeKey = String(parentAdcode);
    if (!ADCODE_PATTERN.test(adcodeKey)) {
      throw new CbvError(
        'CBV-202',
        `No district nodes for adcode '${adcodeKey}': adcode must match ^\\d{6}$.`,
      );
    }
    if (options.signal !== undefined && options.signal.aborted) throw createAbortError();

    // 1. 下级列表只来自 _full
    const childrenUrl = this._endpoint(`${adcodeKey}_full`);
    const children = await this._fetchPayload(childrenUrl, options.signal);
    if (children.ok) return this._deriveNodes(children.payload, adcodeKey, childrenUrl);
    if (children.kind !== 'not-found') {
      throw new CbvError(
        unavailableCode([children.kind]),
        `Cannot load district nodes for adcode '${adcodeKey}': ${childrenUrl} is unavailable (${children.reason}).`,
      );
    }

    // 2. _full 404：探单文件区分「叶节点」与「区划不存在」
    const selfUrl = this._endpoint(adcodeKey);
    const self = await this._fetchPayload(selfUrl, options.signal);
    if (self.ok) return [];
    throw new CbvError(
      unavailableCode([children.kind, self.kind]),
      `No district nodes for adcode '${adcodeKey}': ${childrenUrl} is unavailable (${children.reason}); ` +
        `${selfUrl} is unavailable (${self.reason}).`,
    );
  }

  /** _full 载荷 → 节点列表（剔除 adcode 非 6 位与自身 feature） */
  private _deriveNodes(payload: unknown, parentAdcode: string, url: string): BoundaryNode[] {
    if (!isRecord(payload) || payload.type !== 'FeatureCollection' || !Array.isArray(payload.features)) {
      throw new CbvError(
        'CBV-301',
        `Cannot parse district nodes for adcode '${parentAdcode}': ${url} is not a GeoJSON FeatureCollection.`,
      );
    }
    const nodes: BoundaryNode[] = [];
    for (const feature of payload.features) {
      if (!isRecord(feature)) continue;
      const properties = isRecord(feature.properties) ? feature.properties : null;
      const rawAdcode = properties?.adcode;
      const adcode = rawAdcode === undefined || rawAdcode === null ? '' : String(rawAdcode);
      if (!ADCODE_PATTERN.test(adcode)) continue;
      if (adcode === parentAdcode) continue;
      nodes.push({
        adcode,
        name: readNodeName(properties, adcode),
        level: readNodeLevel(properties, adcode),
        parentAdcode: readNodeParentAdcode(properties, parentAdcode),
        childrenNum: readNodeChildrenNum(properties),
      });
    }
    return nodes;
  }

  private _endpoint(name: string): string {
    return `${this._baseUrl}${name}.json`;
  }

  private _remember(adcode: string, boundary: NormalizedBoundary): NormalizedBoundary {
    this._cache.putBoundary(adcode, this.gcj02, boundary);
    return boundary;
  }

  private _convert(input: unknown, adcode: string): NormalizedBoundary {
    return convertGeoJson(input, { adcode, gcj02: this.gcj02 });
  }

  private async _fetchPayload(url: string, signal?: AbortSignal): Promise<FetchOutcome> {
    const cached = this._cache.getPayload(url);
    if (cached !== undefined) return { ok: true, url, payload: cached };

    const request = this._cache.inflightDedupe(url, () => this._loadFromNetwork(url));

    try {
      const payload = await raceWithAbort(request, signal);
      return { ok: true, url, payload };
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (error instanceof PayloadFetchError) {
        return { ok: false, url, kind: error.kind, reason: error.message };
      }
      throw error;
    }
  }

  private async _loadFromNetwork(url: string): Promise<unknown> {
    const payload = await this._requestJson(url);
    this._cache.putPayload(url, payload);
    return payload;
  }

  /** 单次 HTTP：timeoutMs / 404 / 非 2xx / JSON 解析失败分别归因 */
  private async _requestJson(url: string): Promise<unknown> {
    const controller = new AbortController();
    const timeoutMs = this._timeoutMs;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = timeoutMs > 0
      ? new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new PayloadFetchError('timeout', `request timed out after ${timeoutMs}ms`));
          }, timeoutMs);
        })
      : null;

    try {
      const request = this._fetchImpl(url, { signal: controller.signal });
      request.catch(() => undefined);
      const response = timeoutPromise === null ? await request : await Promise.race([request, timeoutPromise]);

      if (response.status === 404) throw new PayloadFetchError('not-found', 'HTTP 404');
      if (!response.ok) throw new PayloadFetchError('http', `HTTP ${response.status}`);

      let text: string;
      try {
        text = await response.text();
      } catch (error) {
        throw this._transportFailure(error, controller);
      }
      if (controller.signal.aborted) {
        throw new PayloadFetchError('timeout', `request timed out after ${timeoutMs}ms`);
      }
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new PayloadFetchError('parse', 'response body is not valid JSON');
      }
    } catch (error) {
      if (error instanceof PayloadFetchError) throw error;
      throw this._transportFailure(error, controller);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  private _transportFailure(error: unknown, controller: AbortController): PayloadFetchError {
    if (controller.signal.aborted) {
      return new PayloadFetchError('timeout', `request timed out after ${this._timeoutMs}ms`);
    }
    if (isAbortError(error)) {
      return new PayloadFetchError('network', 'request was aborted by the transport');
    }
    return new PayloadFetchError('network', `network error: ${errorMessage(error)}`);
  }
}
