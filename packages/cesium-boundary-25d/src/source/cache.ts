import type { NormalizedBoundary } from '../config';

/**
 * 载荷 / 规范化结果缓存（实例内）：
 * - payload：成功取回的原始载荷（按 URL），失败不入缓存；
 * - boundary：规范化结果（按 adcode + gcj02 开关），失败不入缓存；
 * - inflight：在途请求去重（同 URL 并发只发一次）。
 */
export class SourceCache {
  private readonly _payloads = new Map<string, unknown>();
  private readonly _boundaries = new Map<string, NormalizedBoundary>();
  private readonly _inflight = new Map<string, Promise<unknown>>();

  getPayload(url: string): unknown | undefined {
    return this._payloads.get(url);
  }

  putPayload(url: string, payload: unknown): void {
    this._payloads.set(url, payload);
  }

  getBoundary(adcode: string, gcj02: boolean): NormalizedBoundary | undefined {
    return this._boundaries.get(this._boundaryKey(adcode, gcj02));
  }

  putBoundary(adcode: string, gcj02: boolean, boundary: NormalizedBoundary): void {
    this._boundaries.set(this._boundaryKey(adcode, gcj02), boundary);
  }

  /** 在途去重：同 URL 已有请求则复用，否则执行工厂并登记 */
  inflightDedupe<T>(url: string, factory: () => Promise<T>): Promise<T> {
    const existing = this._inflight.get(url);
    if (existing) return existing as Promise<T>;
    const promise = factory();
    this._inflight.set(url, promise);
    promise.finally(() => this._inflight.delete(url)).catch(() => undefined);
    return promise;
  }

  private _boundaryKey(adcode: string, gcj02: boolean): string {
    return `${adcode}|${gcj02 ? 'gcj02' : 'wgs84'}`;
  }
}
