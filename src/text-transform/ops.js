// 各种文本变换，按 op 分派。入口只做参数校验。
export function transform(text, op, input) {
  switch (op) {
    case 'upper':
      return { result: text.toUpperCase() };
    case 'lower':
      return { result: text.toLowerCase() };
    case 'trim':
      return { result: text.replace(/^\s+|\s+$/g, '') };
    case 'dedupe': {
      const lines = text.split(/\r?\n/);
      const out = [...new Set(lines)];
      return { result: out.join('\n'), removed: lines.length - out.length };
    }
    case 'sort':
      return { result: text.split(/\r?\n/).sort().join('\n') };
    case 'reverse':
      return { result: Array.from(text).reverse().join('') };
    case 'replace': {
      const pattern = String(input?.pattern ?? '');
      if (pattern === '') throw new Error('op=replace 需要 pattern');
      return { result: text.replace(new RegExp(pattern, 'g'), String(input?.replacement ?? '')) };
    }
    default:
      throw new Error(`不支持的 op: ${op}`);
  }
}
