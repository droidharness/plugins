// 时间解析与拆分，供 diff / relative 共用。
export function toMillis(v) {
  if (v === null || v === undefined || v === '') return Number.NaN;
  if (typeof v === 'number') return v;
  const s = String(v).trim();
  if (/^-?\d+$/.test(s)) return Number(s);
  return Date.parse(s);
}

export function parts(ms) {
  const abs = Math.abs(ms);
  return {
    days: Math.floor(abs / 86400000),
    hours: Math.floor(abs / 3600000) % 24,
    minutes: Math.floor(abs / 60000) % 60,
    seconds: Math.floor(abs / 1000) % 60,
  };
}
