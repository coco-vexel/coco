import { ExcelWorkbook, formatCellAddress, parseRangeAddress } from '@coco-vexel/coco-office/excel';
import { fields, integer, text } from './input.mjs';

const dayMs = 86_400_000;

function bounded(address, limit = 100_000) {
  if (typeof address !== 'string' || !/^\$?[A-Z]+\$?[1-9]\d*(?::\$?[A-Z]+\$?[1-9]\d*)?$/i.test(address)) {
    throw new Error('需要带起止行列的 A1 区域，例如 A2:F100。');
  }
  const range = parseRangeAddress(address);
  if (range.startRow + range.rowCount > 1_048_577 || range.startColumn + range.columnCount > 16_385 ||
      range.rowCount * range.columnCount > limit) {
    throw new Error(`请使用有效的 Excel 区域，每次最多处理 ${limit} 个单元格。`);
  }
  return range;
}

function dateDay(text) {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === text ? date.valueOf() / dayMs : null;
}

function cellDateDay(value, date1904) {
  if (typeof value === 'string') return dateDay(value.trim());
  if (!Number.isFinite(value) || value < 0) return null;
  const serial = Math.floor(value);
  if (date1904) return serial - 24_107;
  if (serial === 60) return null;
  return serial - (serial < 60 ? 25_568 : 25_569);
}

const numericComparisons = new Map([
  ['numberLessThan', (cell, target) => cell < target],
  ['numberAtMost', (cell, target) => cell <= target],
  ['numberGreaterThan', (cell, target) => cell > target],
  ['numberAtLeast', (cell, target) => cell >= target],
]);

function matchCondition(condition, range, date1904) {
  fields(condition, ['column', 'operator', 'value']);
  const { column, operator, value } = condition;
  if (typeof column !== 'string' || !/^[A-Z]{1,3}$/i.test(column)) throw new Error('条件列须为 A、B 等 Excel 列名。');
  const offset = parseRangeAddress(`${column}1`).startColumn - range.startColumn;
  if (offset < 0 || offset >= range.columnCount) throw new Error(`条件列 ${column} 超出了目标区域。`);
  let matches;
  if (operator === 'equals' && (typeof value === 'boolean' || Number.isFinite(value) ||
      (typeof value === 'string' && value.trim()))) {
    matches = cell => typeof value === 'string' ? typeof cell === 'string' && cell.trim() === value.trim() : cell === value;
  } else if (operator === 'contains' && typeof value === 'string' && value.trim()) {
    matches = cell => typeof cell === 'string' && cell.includes(value.trim());
  } else if (numericComparisons.has(operator) && Number.isFinite(value)) {
    const compare = numericComparisons.get(operator);
    matches = cell => Number.isFinite(cell) && compare(cell, value);
  } else if (operator === 'dateBefore' || operator === 'dateOnOrAfter') {
    const day = dateDay(value);
    if (day === null) throw new Error('日期条件需要有效的 YYYY-MM-DD 日期。');
    matches = cell => {
      const current = cellDateDay(cell, date1904);
      return current !== null && (operator === 'dateBefore' ? current < day : current >= day);
    };
  } else {
    throw new Error('条件操作符或比较值不受支持。');
  }
  return row => matches(row[offset]);
}

function usedRange(sheet) {
  if (sheet.dimension || !sheet.cells.length) return sheet.dimension ?? null;
  const bounds = sheet.cells.reduce((box, cell) => ({
    firstRow: Math.min(box.firstRow, cell.row), lastRow: Math.max(box.lastRow, cell.row),
    firstColumn: Math.min(box.firstColumn, cell.column), lastColumn: Math.max(box.lastColumn, cell.column),
  }), { firstRow: Infinity, lastRow: 0, firstColumn: Infinity, lastColumn: 0 });
  return `${formatCellAddress(bounds.firstRow, bounds.firstColumn)}:${formatCellAddress(bounds.lastRow, bounds.lastColumn)}`;
}

function colorHex(color) {
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error('颜色需要 #RRGGBB 格式。');
  return color;
}

async function fillRows(sheet, operation, date1904) {
  fields(operation, ['type', 'sheetName', 'range', 'conditions', 'color']);
  const { range, conditions } = operation;
  const color = colorHex(operation.color);
  if (!Array.isArray(conditions) || conditions.length < 1 || conditions.length > 8) {
    throw new Error('标色计划需要工作表名、区域、1 至 8 条条件和 #RRGGBB 颜色。');
  }
  const box = bounded(range);
  const tests = conditions.map(condition => matchCondition(condition, box, date1904));
  const values = await sheet.getRange(box.address).values();
  const changed = [];
  let changedCount = 0;
  let firstRow = null;
  for (let index = 0; index <= values.length; index += 1) {
    const row = values[index];
    if (row && tests.every(test => test(row))) {
      firstRow ??= box.startRow + index;
      changedCount += 1;
    } else if (firstRow !== null) {
      const start = formatCellAddress(firstRow, box.startColumn);
      const end = formatCellAddress(box.startRow + index - 1, box.startColumn + box.columnCount - 1);
      const address = start === end ? start : `${start}:${end}`;
      await sheet.getRange(address).format.fill.setForegroundColor({ rgb: color });
      changed.push(address);
      firstRow = null;
    }
  }
  return { count: changedCount, ranges: changed.slice(0, 50), truncated: changed.length > 50 };
}

function cellValue(value) {
  if (typeof value === 'string') return text(value, '单元格值', 32_767, true);
  if (value === null || typeof value === 'boolean' || Number.isFinite(value)) return value;
  throw new Error('单元格值须为文本、有限数字、布尔值或 null。');
}

async function setCell(sheet, operation) {
  fields(operation, ['type', 'sheetName', 'cell', 'expectedValue', 'value']);
  const address = bounded(operation.cell, 1).address;
  const range = sheet.getRange(address);
  const [[formula]] = await range.formulas();
  if (formula !== null) throw new Error(`${address} 是公式单元格，当前操作会保留公式。`);
  const [[before]] = await range.values();
  if (before !== cellValue(operation.expectedValue)) throw new Error(`${address} 的原值不符，请先读取再编辑。`);
  const value = cellValue(operation.value);
  if (before === value) return { count: 0, address };
  await range.setValues([[value]]);
  return { count: 1, address };
}

export async function openExcel(bytes) {
  const workbook = await ExcelWorkbook.fromZip(bytes, { mode: 'inline' });
  const model = await workbook.toModel().catch(async error => {
    await workbook.dispose();
    throw error;
  });
  function getSheet(name) {
    if (!model.sheets.some(sheet => sheet.name === name)) throw new Error('没有找到指定工作表。');
    return workbook.worksheets.getItem(name);
  }
  return {
    inspect() {
      return { sheets: model.sheets.map(sheet => ({ name: sheet.name, usedRange: usedRange(sheet) })),
        dateSystem: model.date1904 ? '1904' : '1900' };
    },
    async read(selector) {
      fields(selector, ['sheetName', 'range']);
      const { address } = bounded(selector.range, 400);
      const target = getSheet(selector.sheetName).getRange(address);
      const values = await target.values();
      const formulas = await target.formulas();
      const displayed = await target.text();
      const limitCell = value => typeof value === 'string' ? value.slice(0, 512) : value;
      return { sheetName: selector.sheetName, range: address,
        values: values.map(row => row.map(limitCell)), text: displayed.map(row => row.map(limitCell)),
        formulas: formulas.map(row => row.map(limitCell)) };
    },
    find(selector) {
      fields(selector, ['query'], ['sheetName', 'limit']);
      const query = text(selector.query, '关键词', 512);
      const limit = integer(selector.limit ?? 20, '结果数', 1, 50);
      if (selector.sheetName !== undefined) getSheet(selector.sheetName);
      const matches = [];
      for (const sheet of model.sheets) {
        if (selector.sheetName !== undefined && sheet.name !== selector.sheetName) continue;
        for (const cell of sheet.cells) {
          if (cell.value === null || !String(cell.value).includes(query)) continue;
          if (matches.length === limit) return { matches, truncated: true };
          matches.push({ sheetName: sheet.name, cell: cell.address,
            value: typeof cell.value === 'string' ? cell.value.slice(0, 1600) : cell.value });
        }
      }
      return { matches, truncated: false };
    },
    async apply(operations) {
      const changes = [];
      for (const operation of operations) {
        const sheet = getSheet(operation?.sheetName);
        let change;
        if (operation.type === 'fillRows') change = await fillRows(sheet, operation, model.date1904);
        else if (operation.type === 'setCell') change = await setCell(sheet, operation);
        else throw new Error('Excel 操作须为 fillRows 或 setCell。');
        changes.push({ type: operation.type, sheetName: operation.sheetName, ...change });
      }
      return changes;
    },
    toZip: () => workbook.toZip(),
    dispose: () => workbook.dispose(),
  };
}
