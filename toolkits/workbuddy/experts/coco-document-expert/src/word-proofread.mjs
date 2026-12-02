import { fields, integer, text } from './input.mjs';

const readBudget = 12_000;
const maxEdits = 2_000;

export function readProofreadingText(paragraphs, cursor = { paragraph: 1, offset: 0 }) {
  fields(cursor, ['paragraph', 'offset']);
  const start = integer(cursor.paragraph, '段落编号', 1, Math.max(1, paragraphs.length));
  const offset = integer(cursor.offset, '段内位置', 0, paragraphs[start - 1]?.text.length ?? 0);
  const result = { total: paragraphs.length, paragraphs: [], next: null };
  let budget = readBudget;

  for (let index = start - 1; index < paragraphs.length; index++) {
    const value = paragraphs[index].text;
    const from = index === start - 1 ? offset : 0;
    if (from === value.length) continue;
    const number = index + 1;
    let end = Math.min(value.length, from + budget);
    let entry = [number, value.slice(from, end)];
    let cost = JSON.stringify(entry).length + 1;
    if (end < value.length || cost > budget) {
      if (result.paragraphs.length) {
        result.next = { paragraph: number, offset: from };
        break;
      }
      while (cost > budget) {
        end = from + Math.floor((end - from) / 2);
        entry = [number, value.slice(from, end)];
        cost = JSON.stringify(entry).length + 1;
      }
      // Keep both UTF-16 units of a supplementary character in the same chunk.
      if (/[\uD800-\uDBFF]$/u.test(entry[1])) {
        end--;
        entry[1] = value.slice(from, end);
      }
      result.next = { paragraph: number, offset: end };
    }
    result.paragraphs.push(entry);
    budget -= cost;
    if (result.next) break;
  }
  return result;
}

export async function applyProofreading(plan, paragraphs, corrections) {
  if (!Array.isArray(corrections) || corrections.length > 128) {
    throw new Error('一次全文校对最多提供 128 组替换。');
  }
  const matches = new Map();
  let editCount = 0;
  const changes = corrections.map(correction => {
    fields(correction, ['search', 'replacement', 'paragraphs']);
    const search = text(correction.search, '原文', 512);
    const replacement = text(correction.replacement, '新内容', 512, true);
    if (search === replacement || /[\r\n\t]/u.test(search + replacement)) {
      throw new Error('校对需要不同的原文和替换内容，两者均限单行文字。');
    }
    const all = correction.paragraphs === 'all';
    if (!all && (!Array.isArray(correction.paragraphs) || !correction.paragraphs.length)) {
      throw new Error('校对范围须为段落编号数组或 all。');
    }
    const targets = all ? paragraphs.keys() : new Set(correction.paragraphs.map(number =>
      integer(number, '段落编号', 1, paragraphs.length) - 1));
    let count = 0;
    for (const index of targets) {
      const paragraph = paragraphs[index];
      const source = paragraph.text;
      let start = source.indexOf(search);
      if (start < 0 && !all) throw new Error(`第 ${index + 1} 段找不到指定原文。`);
      if (start < 0) continue;
      const edits = matches.get(index) ?? [];
      matches.set(index, edits);
      while (start >= 0) {
        if (++editCount > maxEdits) throw new Error(`一次全文校对最多修改 ${maxEdits} 处。`);
        const end = start + search.length;
        edits.push({ start, end, replacement });
        count++;
        start = source.indexOf(search, end);
      }
      plan.replaceTextInParagraph(paragraph.paraId, search, replacement, { scope: 'all' });
    }
    if (!count) throw new Error(`校对范围内找不到「${search}」。`);
    return { search, replacement, count };
  });
  if (!editCount) return changes;

  const expected = new Map();
  for (const [index, edits] of matches) {
    const parts = [];
    let offset = 0;
    for (const edit of edits.sort((a, b) => a.start - b.start)) {
      if (edit.start < offset) throw new Error(`第 ${index + 1} 段有重叠的校对项。`);
      parts.push(paragraphs[index].text.slice(offset, edit.start), edit.replacement);
      offset = edit.end;
    }
    parts.push(paragraphs[index].text.slice(offset));
    expected.set(index, parts.join(''));
  }
  await plan.apply();
  for (const [index, value] of expected) {
    if (await paragraphs[index].getText() !== value) {
      throw new Error(`第 ${index + 1} 段的修改结果与计划不一致，请检查原文和替换内容是否互相影响。`);
    }
  }
  return changes;
}
