import { WordDocument } from '@coco-vexel/coco-office/word';
import { fields, integer, snippet, text, uniqueMatch } from './input.mjs';
import { applyProofreading, readProofreadingText } from './word-proofread.mjs';

const scope = { scope: 'all', includeTableInfo: true };

function describe(paragraph, number) {
  return { paragraph: number, story: paragraph.story, style: paragraph.styleId,
    table: paragraph.table, ...snippet(paragraph.text) };
}

export async function openWord(bytes) {
  const doc = await WordDocument.fromZip(bytes, { docId: 'workbuddy-attachment', mode: 'inline' });
  const listParagraphs = async () => (await doc.paragraphs.list({ ...scope, pagination: { mode: 'all' } })).paragraphs;

  async function readPage(page, limit) {
    const { paragraphs, pagination } = await doc.paragraphs.list({
      ...scope, pagination: { mode: 'byCount', pageIndex: page - 1, pageSize: limit },
    });
    return { page, limit, total: pagination.totalParagraphs,
      paragraphs: paragraphs.map((paragraph, index) => describe(paragraph, (page - 1) * limit + index + 1)) };
  }

  return {
    inspect: () => readPage(1, 8),
    read(selector) {
      fields(selector, ['page'], ['limit']);
      return readPage(integer(selector.page, '页号', 1, 100_000), integer(selector.limit ?? 12, '读取数', 1, 24));
    },
    async find(selector) {
      fields(selector, ['query'], ['limit']);
      const query = text(selector.query, '关键词', 512);
      const limit = integer(selector.limit ?? 20, '结果数', 1, 30);
      const paragraphs = await listParagraphs();
      const matches = [];
      for (const [index, paragraph] of paragraphs.entries()) {
        const matchAt = paragraph.text.indexOf(query);
        if (matchAt < 0) continue;
        if (matches.length === limit) return { matches, truncated: true };
        const excerptStart = Math.max(0, matchAt - 450);
        matches.push({ ...describe(paragraph, index + 1), matchAt, excerptStart,
          ...snippet(paragraph.text.slice(excerptStart), 1100) });
      }
      return { matches, truncated: false };
    },
    async readForProofread(cursor) {
      return readProofreadingText(await listParagraphs(), cursor);
    },
    async proofread(corrections) {
      return applyProofreading(doc.plan(), await listParagraphs(), corrections);
    },
    async apply(operations) {
      // The SDK assigns missing paragraph IDs on open. Ordinals refer to this
      // source hash and are resolved to live handles for this execution only.
      const paragraphs = await listParagraphs();
      const changes = [];
      for (const operation of operations) {
        const type = operation?.type;
        if (type !== 'replaceText' && type !== 'insertAfter') throw new Error('Word 操作须为 replaceText 或 insertAfter。');
        const number = integer(operation.paragraph, '段落编号', 1, paragraphs.length);
        const paragraph = paragraphs[number - 1];
        const current = await paragraph.getText();
        if (current === null) throw new Error('目标段落已不可用。');
        if (type === 'replaceText') {
          fields(operation, ['type', 'paragraph', 'search', 'replacement']);
          const search = text(operation.search, '原文', 8000);
          const replacement = text(operation.replacement, '新内容', 8000, true);
          const offset = uniqueMatch(current, search);
          if (search === replacement) {
            changes.push({ type, paragraph: number, count: 0 });
            continue;
          }
          await paragraph.findText(search).replaceWith(replacement);
          const expected = current.slice(0, offset) + replacement + current.slice(offset + search.length);
          if (await paragraph.getText() !== expected) throw new Error('修改后的段落与计划不一致。');
        } else {
          fields(operation, ['type', 'paragraph', 'expectedText', 'text']);
          if (current !== text(operation.expectedText, '锚点全文', 16_000, true)) throw new Error('锚点段落原文不符。');
          const inserted = await paragraph.insertAfter(text(operation.text, '新增段落', 8000), { style: 'inherit' });
          if (inserted.insertedParagraphs.length !== 1) throw new Error('未能新增段落。');
        }
        changes.push({ type, paragraph: number, count: 1 });
      }
      return changes;
    },
    toZip: () => doc.toZip(),
    dispose: () => doc.dispose(),
  };
}
