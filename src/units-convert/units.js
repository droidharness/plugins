// 单位表与换算。单独一个模块，入口 index.js 只负责参数适配。
export const LENGTH = { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344 };
export const MASS = { mg: 1e-6, g: 0.001, kg: 1, t: 1000, oz: 0.028349523125, lb: 0.45359237 };
export const DATA = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 };
export const TIME = { ms: 0.001, s: 1, min: 60, h: 3600, day: 86400 };

const TEMPERATURES = new Set(['c', 'f', 'k']);
const TABLES = [LENGTH, MASS, DATA, TIME];

export function convert(value, from, to) {
  const f = String(from ?? '').trim().toLowerCase();
  const t = String(to ?? '').trim().toLowerCase();
  if (!Number.isFinite(value)) throw new Error('value 必须是数字');

  if (TEMPERATURES.has(f) || TEMPERATURES.has(t)) {
    if (!(TEMPERATURES.has(f) && TEMPERATURES.has(t))) {
      throw new Error(`温度不能和别的量纲互转: ${f} -> ${t}`);
    }
    const celsius = f === 'c' ? value : f === 'f' ? (value - 32) * 5 / 9 : value - 273.15;
    const out = t === 'c' ? celsius : t === 'f' ? celsius * 9 / 5 + 32 : celsius + 273.15;
    return { value, from: f, to: t, result: round(out) };
  }

  const table = TABLES.find((x) => x[f] !== undefined && x[t] !== undefined);
  if (!table) throw new Error(`不支持的单位组合: ${f} -> ${t}`);
  return { value, from: f, to: t, result: round((value * table[f]) / table[t]) };
}

function round(x) {
  const r = Math.round(x * 1e10) / 1e10;
  return Object.is(r, -0) ? 0 : r;
}
