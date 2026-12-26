import * as Cesium from 'cesium';

/**
 * 扫光带 GLSL 片段（边界扫光 / 内部扫光共用）：
 * x = fract(st.x − phase)：x = 0 是亮线前沿；相位沿 +st.x 推进（画面左 → 右），
 * 拖尾在 x 接近 1 一侧逐渐变淡。细亮线宽度由 u_sweepLineScale 缩放。
 */
const SWEEP_BAND_GLSL = `
    float x = fract(materialInput.st.x - u_sweepPhase);
    float distToHead = min(x, 1.0 - x);
    const float SWEEP_LINE_HALF = 0.004;
    const float SWEEP_LINE_SOFT = 0.006;
    float lineScale = max(u_sweepLineScale, 0.0001);
    float lineHalf = SWEEP_LINE_HALF * lineScale;
    float lineSoft = SWEEP_LINE_SOFT * lineScale;
    float line = 1.0 - smoothstep(lineHalf, lineHalf + lineSoft, distToHead);
    const float SWEEP_TAIL_LENGTH = 0.22;
    const float SWEEP_TAIL_STRENGTH = 0.55;
    float behind = 1.0 - x;
    float tail = behind < SWEEP_TAIL_LENGTH
      ? pow(1.0 - behind / SWEEP_TAIL_LENGTH, 2.0) * SWEEP_TAIL_STRENGTH
      : 0.0;
    float band = clamp(max(line, tail), 0.0, 1.0);
`;

/**
 * 纯色自发光材质 + 边界扫光扩展：
 * gate = u_sweepEnabled × u_sweepColor.a × band；gate = 0 时 mix(基色, 扫光, 0.0) 位精确等于基色。
 */
const SOLID_BOUNDARY_COLOR_SOURCE = `
  uniform vec4 u_color;
  uniform vec4 u_sweepColor;
  uniform float u_sweepPhase;
  uniform float u_sweepEnabled;
  uniform float u_sweepLineScale;
  czm_material czm_getMaterial(czm_materialInput materialInput) {
    czm_material material = czm_getDefaultMaterial(materialInput);
    ${SWEEP_BAND_GLSL}
    float gate = u_sweepEnabled * u_sweepColor.a * band;
    material.diffuse = mix(u_color.rgb, u_sweepColor.rgb, gate);
    material.emission = mix(u_color.rgb * 0.45, u_sweepColor.rgb, gate);
    material.alpha = u_color.a;
    return material;
  }
`;

export interface SweepUniformState {
  sweepColor: Cesium.Color;
  sweepPhase: number;
  sweepEnabled: number;
}

/** 纯色自发光材质（顶面承接边界扫光；墙材质省略 sweep → gate=0 位精确基色） */
export function createSolidBoundaryColorMaterial(color: Cesium.Color, sweep?: SweepUniformState): Cesium.Material {
  return new Cesium.Material({
    fabric: {
      type: 'SolidBoundaryColor',
      uniforms: {
        u_color: color,
        u_sweepColor: sweep?.sweepColor ?? color,
        u_sweepPhase: sweep?.sweepPhase ?? 0,
        u_sweepEnabled: sweep?.sweepEnabled ?? 0,
        u_sweepLineScale: 1,
      },
      source: SOLID_BOUNDARY_COLOR_SOURCE,
    },
    translucent: false,
  });
}

/** 轮廓 / 纯色填充用的内置 Color 材质 */
export function createOutlineMaterial(color: Cesium.Color): Cesium.Material {
  return Cesium.Material.fromType('Color', { color });
}

/**
 * 区域内部扫光材质：只画移动亮线 / 拖尾、基色全透明（alpha = gate），
 * 叠加在边界内部面之上，不遮挡底下影像。
 */
const INNER_SWEEP_SOURCE = `
  uniform vec4 u_sweepColor;
  uniform float u_sweepPhase;
  uniform float u_sweepEnabled;
  uniform float u_sweepLineScale;
  czm_material czm_getMaterial(czm_materialInput materialInput) {
    czm_material material = czm_getDefaultMaterial(materialInput);
    ${SWEEP_BAND_GLSL}
    float gate = u_sweepEnabled * u_sweepColor.a * band;
    material.diffuse = u_sweepColor.rgb;
    material.emission = u_sweepColor.rgb;
    material.alpha = gate;
    return material;
  }
`;

export function createInnerSweepMaterial(
  color: Cesium.Color,
  sweep?: SweepUniformState,
  lineWidthScale = 1,
): Cesium.Material {
  return new Cesium.Material({
    fabric: {
      type: 'InnerSweep',
      uniforms: {
        u_sweepColor: sweep?.sweepColor ?? color,
        u_sweepPhase: sweep?.sweepPhase ?? 0,
        u_sweepEnabled: sweep?.sweepEnabled ?? 0,
        u_sweepLineScale: lineWidthScale,
      },
      source: INNER_SWEEP_SOURCE,
    },
    translucent: true,
  });
}
