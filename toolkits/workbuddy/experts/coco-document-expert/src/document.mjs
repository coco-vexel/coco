import { createHash, randomUUID } from 'node:crypto';
import { Console } from 'node:console';
import { open, readFile, realpath, stat, unlink } from 'node:fs/promises';
import { basename, extname, isAbsolute, join } from 'node:path';
import { openExcel } from './excel-codeplan.mjs';
import { openWord } from './word.mjs';
import { openPresentation } from './ppt.mjs';
import { fields } from './input.mjs';

const formats = new Map([['.docx', openWord], ['.xlsx', openExcel], ['.pptx', openPresentation]]);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Reserve stdout for the machine-readable receipt. The SDK logs to console.
globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });

async function saveCopy(source, extension, bytes) {
  const stem = basename(source, extname(source)).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 75);
  const output = join(process.cwd(), `${stem}-Coco-${randomUUID().slice(0, 8)}${extension}`);
  const handle = await open(output, 'wx');
  try {
    try {
      await handle.writeFile(bytes);
    } finally {
      await handle.close();
    }
  } catch (error) {
    await unlink(output).catch(() => {});
    throw error;
  }
  return { output, link: `[打开文档副本](<${output.replaceAll('\\', '/')}>)` };
}

async function readRequest() {
  const args = process.argv.slice(2);
  const requestPath = args.length === 1 && !args[0].startsWith('-') ? args[0] :
    args.length === 2 && args[0] === '--input-file' ? args[1] : undefined;
  if (requestPath !== undefined) {
    const info = await stat(requestPath);
    if (!info.isFile()) throw new Error('计划路径必须指向 JSON 文件。');
    if (info.size > 512 * 1024) throw new Error('计划 JSON 超出大小限制。');
    return readFile(requestPath, 'utf8');
  }
  if (args.length) throw new Error('请从标准输入或 --input-file 传入 JSON。');
  process.stdin.setEncoding('utf8');
  let raw = '';
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > 512 * 1024) throw new Error('计划 JSON 超出大小限制。');
  }
  return raw;
}

async function execute(request) {
  if (!request || typeof request.source !== 'string' || !isAbsolute(request.source)) {
    throw new Error('请提供当前任务中附件的本地绝对路径。');
  }
  const extension = extname(request.source).toLowerCase();
  const openDocument = formats.get(extension);
  if (!openDocument) throw new Error('Coco 支持 DOCX、XLSX、PPTX 附件。');
  const proofreading = request.action === 'proofread';
  const editing = request.action === 'apply' || proofreading;
  switch (request.action) {
    case 'apply':
      fields(request, ['action', 'source', 'sourceSha256', 'operations']);
      if (!Array.isArray(request.operations) || !request.operations.length || request.operations.length > 30) {
        throw new Error('一次计划需要 1 至 30 项操作。');
      }
      break;
    case 'proofread':
      fields(request, ['action', 'source', 'sourceSha256', 'corrections']);
      break;
    case 'readForProofread':
      fields(request, ['action', 'source'], ['cursor']);
      break;
    case 'inspect':
      fields(request, ['action', 'source']);
      break;
    case 'read':
    case 'find':
      fields(request, ['action', 'source', 'selector']);
      break;
    default:
      throw new Error('未知的文档操作。');
  }
  if ((proofreading || request.action === 'readForProofread') && extension !== '.docx') {
    throw new Error('全文校对操作需要 DOCX 文件。');
  }

  const source = await realpath(request.source);
  const info = await stat(source);
  if (!info.isFile() || info.size > 64 * 1024 * 1024) throw new Error('请选择不超过 64 MB 的本地文档。');
  const bytes = await readFile(source);
  const sourceSha256 = hash(bytes);
  if (editing && request.sourceSha256 !== sourceSha256) {
    throw new Error('附件与读取时不一致。请重新读取这份附件再生成计划。');
  }

  const document = await openDocument(bytes);
  const format = extension.slice(1);
  const base = { format, sourceSha256 };
  try {
    if (request.action === 'readForProofread') return { ...base, ...await document.readForProofread(request.cursor) };
    if (!editing) return { ...base, ...await document[request.action](request.selector) };
    const changes = proofreading ? await document.proofread(request.corrections) : await document.apply(request.operations);
    if (changes.every(change => change.count === 0)) return { ...base, changes };
    const result = await document.toZip();
    if (hash(await readFile(source)) !== sourceSha256) {
      throw new Error('附件在处理期间发生变化。请重新读取后再试。');
    }
    return { ...base, changes, ...await saveCopy(source, extension, result) };
  } finally {
    await document.dispose?.();
  }
}

try {
  const raw = await readRequest();
  const result = await execute(JSON.parse(raw.replace(/^\uFEFF/, '')));
  process.stdout.write(JSON.stringify({ ok: true, ...result }) + '\n');
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, error: error.message }) + '\n');
  process.exitCode = 1;
}
