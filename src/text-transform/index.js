import { transform } from './ops.js';

// 元数据只写在这里：id、标题、说明、参数 schema。构建时生成 SKILL.md 的
// frontmatter、manifest.json 和订阅源条目；目录名就是插件名。
export const meta = {
  tool: 'transform',
  title: '文本变换',
  description: '文本变换：大小写、去首尾空白、按行去重、按行排序、反转、正则替换。',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string' },
      op: {
        type: 'string',
        enum: ['upper', 'lower', 'trim', 'dedupe', 'sort', 'reverse', 'replace'],
      },
      pattern: { type: 'string', description: 'op=replace 时的正则' },
      replacement: { type: 'string', description: 'op=replace 时的替换文本' },
    },
    required: ['text', 'op'],
    additionalProperties: false,
  },
  example: { text: 'b\na', op: 'sort' },
};

export function run(input, entry) {
  if (entry && entry !== 'transform') throw new Error(`未知入口: ${entry}`);
  return transform(String(input?.text ?? ''), String(input?.op ?? ''), input);
}
