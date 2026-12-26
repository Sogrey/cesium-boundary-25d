/** 规范化边界数据契约：BoundaryRenderer#create 的入参形状，顶点保真（不得简化）。 */
export interface BoundaryRing {
  /** WGS84 [lon, lat]（度），外环 CCW、洞 CW */
  positions: [number, number][];
}

export interface NormalizedBoundaryPolygon {
  /** 外环 */
  exterior: BoundaryRing;
  /** 洞（无洞为空数组） */
  holes: BoundaryRing[];
}

export interface NormalizedBoundary {
  adcode?: string;
  name?: string;
  polygons: NormalizedBoundaryPolygon[];
}
