import type { NormalizedBoundary } from '../config';

/** 区划级别 */
export type BoundaryLevel = 'country' | 'province' | 'city' | 'district';

/** 区划节点 */
export interface BoundaryNode {
  /** 6 位数字串 */
  adcode: string;
  name: string;
  level: BoundaryLevel;
  parentAdcode: string;
  /** 下级区划数；0 = 叶节点 */
  childrenNum: number;
}

/** 单次调用选项（取消不映射 CBV 码） */
export interface LoadOptions {
  signal?: AbortSignal;
}

/** 数据源公共选项 */
export interface BoundarySourceOptions {
  /** 源坐标是否为 GCJ-02 */
  gcj02?: boolean;
  /** 单次 HTTP 超时（毫秒），默认 10000；0 = 不限 */
  timeoutMs?: number;
  /** 注入 fetch */
  fetchImpl?: typeof fetch;
}

/** 边界数据唯一入口契约 */
export interface BoundarySource {
  readonly id: string;
  readonly gcj02: boolean;
  load(adcode: string, options?: LoadOptions): Promise<NormalizedBoundary>;
  loadNodes(parentAdcode: string, options?: LoadOptions): Promise<BoundaryNode[]>;
}
