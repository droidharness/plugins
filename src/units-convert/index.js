import { convert } from './units.js';

// 元数据只写在这里：id、标题、说明、参数 schema。构建时生成 SKILL.md 的
// frontmatter、manifest.json 和订阅源条目；目录名就是插件名。
export const meta = {
  id: 'tools/units',
  tool: 'convert',
  title: '单位换算',
  description: '单位换算（长度、重量、温度、数据量、时间）。例：3.5 英里等于多少公里、100°F 是多少°C。',
  parameters: {
    type: 'object',
    properties: {
      value: { type: 'number', description: '数值' },
      from: { type: 'string', description: '源单位，如 mi' },
      to: { type: 'string', description: '目标单位，如 km' },
    },
    required: ['value', 'from', 'to'],
    additionalProperties: false,
  },
  example: { value: 5, from: 'm', to: 'cm' },
};

export function run(input, entry) {
  if (entry && entry !== 'convert') throw new Error(`未知入口: ${entry}`);
  return convert(Number(input?.value), input?.from, input?.to);
}
