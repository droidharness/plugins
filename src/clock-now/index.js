// 元数据只写在这里：id、标题、说明、参数 schema。构建时生成 SKILL.md 的
// frontmatter、manifest.json 和订阅源条目；目录名就是插件名。
export const meta = {
  id: 'author/clock',
  tool: 'now',
  title: '设备时间',
  description: '返回设备当前时间、内核版本，并回显给定文本。用于「现在几点」「这台机器是什么设备」。',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: '可选，原样回显' },
    },
    additionalProperties: false,
  },
  example: { text: 'hi' },
};

export function run(input, entry) {
  if (entry && entry !== 'now') throw new Error(`未知入口: ${entry}`);

  const info = JSON.parse(host.call('device_info', '{}'));
  return {
    now: new Date().toISOString(),
    kernel: info?.value?.kernel ?? null,
    echo: input?.text ? String(input.text) : null,
  };
}
