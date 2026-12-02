import { fromZip, getPart, markDirty, toZip } from '@coco-vexel/coco-office/pack';
import { PresentationCore } from '@coco-vexel/coco-office/ppt';
import { fields, integer, snippet, text, uniqueMatch } from './input.mjs';

const presentationNS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const drawingNS = 'http://schemas.openxmlformats.org/drawingml/2006/main';

function* shapes(items) {
  for (const item of items) {
    yield item;
    if (item.children) yield* shapes(item.children);
  }
}

function describe(shape) {
  return { shapeId: shape.id, name: shape.name, kind: shape.kind,
    ...(shape.text ? snippet(shape.text.text) : {}),
    ...(shape.table ? { table: {
      rows: shape.table.values.length,
      values: shape.table.values.slice(0, 10).map(row => row.slice(0, 10).map(value => value.slice(0, 256))),
    } } : {}) };
}

function textGroups(body) {
  const groups = [];
  for (const paragraph of Array.from(body.children).filter(child => child.namespaceURI === drawingNS && child.localName === 'p')) {
    let group = [];
    for (const run of Array.from(paragraph.children)) {
      const value = run.namespaceURI === drawingNS && run.localName === 'r'
        ? Array.from(run.children).find(child => child.namespaceURI === drawingNS && child.localName === 't') : null;
      if (value) {
        group.push(value);
      } else if (group.length) {
        groups.push(group);
        group = [];
      }
    }
    if (group.length) groups.push(group);
  }
  return groups;
}

function replaceShapeText(pkg, slide, operation) {
  fields(operation, ['type', 'slide', 'shapeId', 'search', 'replacement']);
  const shapeId = text(operation.shapeId, '形状标识', 150);
  const search = text(operation.search, '原文', 8000);
  const replacement = text(operation.replacement, '新内容', 8000, true);
  if (/[\t\r\n]/u.test(search + replacement)) throw new Error('请在一个 PPT 段落内替换单行文字。');
  const part = getPart(pkg, slide.path);
  const tagged = Array.from(part?.xmlDom?.getElementsByTagNameNS(presentationNS, 'cNvPr') ?? [])
    .filter(node => node.getAttribute('id') === shapeId && node.parentNode?.parentNode?.localName === 'sp');
  if (tagged.length !== 1) throw new Error('没有定位到唯一的 PPT 文本形状。');
  const shape = tagged[0].parentNode.parentNode;
  const body = Array.from(shape.children).find(child => child.namespaceURI === presentationNS && child.localName === 'txBody');
  if (!body) throw new Error('目标形状没有可编辑文本。');
  const allText = Array.from(body.getElementsByTagNameNS(drawingNS, 'p'))
    .map(paragraph => Array.from(paragraph.getElementsByTagNameNS(drawingNS, 't')).map(value => value.textContent).join('')).join('\n');
  uniqueMatch(allText, search);
  const group = textGroups(body).find(nodes => nodes.map(node => node.textContent).join('').includes(search));
  if (!group) throw new Error('目标文字跨越字段或非文本对象，请缩小修改范围。');
  if (search === replacement) return 0;
  const start = group.map(node => node.textContent).join('').indexOf(search);
  const end = start + search.length;
  let offset = 0;
  for (const node of group) {
    const value = node.textContent;
    const next = offset + value.length;
    if (offset < end && next > start && value.length) {
      node.textContent = value.slice(0, Math.max(0, start - offset)) +
        (offset <= start ? replacement : '') + value.slice(Math.min(value.length, end - offset));
    }
    offset = next;
  }
  markDirty(part);
  return 1;
}

export async function openPresentation(bytes) {
  const pkg = await fromZip(bytes);
  const { slides } = PresentationCore.fromPackage(pkg).toModel();
  function getSlide(number) {
    return slides[integer(number, '幻灯片编号', 1, slides.length) - 1];
  }
  return {
    inspect() {
      return { total: slides.length, slides: slides.slice(0, 60).map((slide, index) => ({
        slide: index + 1, title: slide.title?.slice(0, 300), shapes: slide.shapes.length,
      })) };
    },
    read(selector) {
      fields(selector, ['slide'], ['offset']);
      const slide = getSlide(selector.slide);
      const entries = [...shapes(slide.shapes)];
      const offset = integer(selector.offset ?? 0, '形状起点', 0, entries.length);
      return { slide: selector.slide, title: slide.title, totalShapes: entries.length, offset,
        shapes: entries.slice(offset, offset + 20).map(describe), notes: snippet(slide.notes?.text ?? '') };
    },
    find(selector) {
      fields(selector, ['query'], ['limit']);
      const query = text(selector.query, '关键词', 512);
      const limit = integer(selector.limit ?? 20, '结果数', 1, 30);
      const matches = [];
      for (const [index, slide] of slides.entries()) {
        for (const shape of shapes(slide.shapes)) {
          const content = shape.text?.text ?? shape.table?.values.flat().join('\n') ?? '';
          const matchAt = content.indexOf(query);
          if (matchAt < 0) continue;
          if (matches.length === limit) return { matches, truncated: true };
          matches.push({ slide: index + 1, shapeId: shape.id, kind: shape.kind, name: shape.name,
            ...snippet(content.slice(Math.max(0, matchAt - 450)), 1100) });
        }
        if (slide.notes?.text.includes(query)) {
          if (matches.length === limit) return { matches, truncated: true };
          matches.push({ slide: index + 1, kind: 'notes', ...snippet(slide.notes.text) });
        }
      }
      return { matches, truncated: false };
    },
    apply(operations) {
      return operations.map(operation => {
        if (operation?.type !== 'replaceText') throw new Error('PPT 操作须为 replaceText。');
        const count = replaceShapeText(pkg, getSlide(operation.slide), operation);
        return { type: operation.type, slide: operation.slide, shapeId: operation.shapeId, count };
      });
    },
    toZip: () => toZip(pkg),
  };
}
