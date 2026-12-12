import { toMillis, parts } from '../datetime-diff/time.js';

// 元数据只写在这里：id、标题、说明、参数 schema。构建时生成 SKILL.md 的
// frontmatter、manifest.json 和订阅源条目；目录名就是插件名。
export const meta = {
  tool: 'relative',
  title: '相对时间',
  description: '把一个时间点说成「多久之前 / 多久之后」，相对设备当前时间。',
  parameters: {
    type: 'object',
    properties: {
      at: { type: 'string', description: '时间点，ISO 8601 或毫秒时间戳' },
    },
    required: ['at'],
    additionalProperties: false,
  },
  example: { at: '2020-01-01T00:00:00Z' },
};

export function run(input, entry) {
  if (entry && entry !== 'relative') throw new Error(`未知入口: ${entry}`);

  const at = toMillis(input?.at);
  if (Number.isNaN(at)) throw new Error('at 解析不了');

  const delta = Date.now() - at;
  const p = parts(delta);
  const amount = p.days > 0 ? `${p.days} 天`
    : p.hours > 0 ? `${p.hours} 小时`
    : p.minutes > 0 ? `${p.minutes} 分钟`
    : `${p.seconds} 秒`;

  return {
    at: new Date(at).toISOString(),
    now: new Date().toISOString(),
    human: delta >= 0 ? `${amount}前` : `${amount}后`,
    milliseconds: delta,
  };
}
