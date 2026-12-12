import { toMillis, parts } from './time.js';

// 元数据只写在这里：id、标题、说明、参数 schema。构建时生成 SKILL.md 的
// frontmatter、manifest.json 和订阅源条目；目录名就是插件名。
export const meta = {
  tool: 'diff',
  title: '时间差',
  description: '计算两个时间点之间的差（天/时/分/秒）。用于「从某天到现在过了多久」「两个日期差几天」。',
  parameters: {
    type: 'object',
    properties: {
      from: { type: 'string', description: '起点，ISO 8601 或毫秒时间戳' },
      to: { type: 'string', description: '终点，可省略（默认设备当前时间）' },
    },
    required: ['from'],
    additionalProperties: false,
  },
  example: { from: '2026-01-01T00:00:00Z', to: '2026-01-02T06:30:00Z' },
};

export function run(input, entry) {
  if (entry && entry !== 'diff') throw new Error(`未知入口: ${entry}`);

  const from = toMillis(input?.from);
  let to = toMillis(input?.to);
  if (Number.isNaN(from)) throw new Error('from 解析不了');
  if (Number.isNaN(to)) to = Date.now();

  const delta = to - from;
  const p = parts(delta);
  return {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    milliseconds: delta,
    direction: delta >= 0 ? 'after' : 'before',
    ...p,
  };
}
