export function fields(value, required, optional = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      required.some(key => !Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) {
    throw new Error(`需要字段 ${required.join('、')}${optional.length ? `，可选 ${optional.join('、')}` : ''}。`);
  }
}

export function integer(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} 必须是 ${min} 至 ${max} 的整数。`);
  }
  return value;
}

export function text(value, name, max, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim()) ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value)) {
    throw new Error(`${name} 需要${allowEmpty ? '' : '非空'}文本，最多 ${max} 字符。`);
  }
  return value;
}

export function snippet(value, limit = 1600) {
  return { text: value.slice(0, limit), truncated: value.length > limit };
}

export function uniqueMatch(value, search) {
  const index = value.indexOf(search);
  if (index < 0 || value.indexOf(search, index + 1) >= 0) {
    throw new Error('目标中的原文必须恰好出现一次。请重新读取目标并提供更具体的原文。');
  }
  return index;
}
