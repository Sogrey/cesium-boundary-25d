import { CbvError } from './cbv-error';
import {
  CSS_COLOR_PATTERN,
  EFFECT_FIELD_REGISTRY,
  type EffectConfig,
  type EffectFieldDef,
} from './registry';

function describeValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'string') return `'${value}'`;
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'object') return Array.isArray(value) ? 'an array' : 'an object';
  return String(value);
}

function fail(code: string, message: string): never {
  throw new CbvError(code, message);
}

/**
 * 校验效果配置：整体原子（任何字段失败即整份拒绝）；缺省字段补注册表默认值。
 * @throws CbvError CBV-400（不是对象）/ CBV-404（未知字段）/ CBV-405（类型错）/ CBV-406（越界/颜色非法）
 */
export function validateEffectConfig(raw: unknown): EffectConfig {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('CBV-400', `Effect config must be a JSON object; received: ${describeValue(raw)}.`);
  }
  const input = raw as Record<string, unknown>;

  for (const key of Object.keys(input)) {
    if (!(key in EFFECT_FIELD_REGISTRY)) {
      fail('CBV-404', `Unknown effect config field: '${key}'.`);
    }
  }

  const output: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(EFFECT_FIELD_REGISTRY) as Array<[string, EffectFieldDef]>) {
    if (!(name in input)) {
      output[name] = def.default;
      continue;
    }
    const value = input[name];
    switch (def.type) {
      case 'number': {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          fail('CBV-405', `Field '${name}' must be a finite number; received: ${describeValue(value)}.`);
        }
        if (value < def.min || value > def.max) {
          fail('CBV-406', `Field '${name}' is out of range: expected ${def.min} to ${def.max} ${def.unit}, received ${value}.`);
        }
        break;
      }
      case 'color': {
        if (typeof value !== 'string') {
          fail('CBV-405', `Field '${name}' must be a color string; received: ${describeValue(value)}.`);
        }
        if (!CSS_COLOR_PATTERN.test(value)) {
          fail('CBV-406', `Field '${name}' has an invalid color format: expected #RRGGBB or #RRGGBBAA, received ${describeValue(value)}.`);
        }
        break;
      }
      case 'boolean': {
        if (typeof value !== 'boolean') {
          fail('CBV-405', `Field '${name}' must be a boolean; received: ${describeValue(value)}.`);
        }
        break;
      }
    }
    output[name] = value;
  }
  return output as EffectConfig;
}
