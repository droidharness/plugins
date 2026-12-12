// 元数据只写在这里：id、标题、说明、参数 schema。构建时生成 SKILL.md 的
// frontmatter、manifest.json 和订阅源条目；目录名就是插件名。
export const meta = {
  tool: 'analyze',
  title: '文本分析',
  description: '统计一段文本的字符数、去空白字符数、单词数、中文字数、行数、UTF-8 字节数。',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: '要统计的文本' },
    },
    required: ['text'],
    additionalProperties: false,
  },
  example: { text: 'hello 世界' },
};

function utf8Length(s) {
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
}

export function run(input, entry) {
  if (entry && entry !== 'analyze') throw new Error(`未知入口: ${entry}`);
  const text = String(input?.text ?? '');
  return {
    chars: Array.from(text).length,
    charsNoSpace: Array.from(text.replace(/\s/g, '')).length,
    words: (text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || []).length,
    cjk: (text.match(/[\u3400-\u4dbf\u4e00-\u9fff]/g) || []).length,
    lines: text === '' ? 0 : text.split(/\r?\n/).length,
    utf8Bytes: utf8Length(text),
  };
}
