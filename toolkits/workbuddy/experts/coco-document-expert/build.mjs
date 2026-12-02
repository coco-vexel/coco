import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { build } from 'esbuild';
import JSZip from 'jszip';

const expert = import.meta.dirname;
const manifestPath = '.codebuddy-plugin/plugin.json';
const manifest = JSON.parse(await readFile(join(expert, manifestPath), 'utf8'));
const packageInfo = JSON.parse(await readFile(join(expert, 'package.json'), 'utf8'));
if (manifest.name !== packageInfo.name || manifest.version !== packageInfo.version) {
  throw new Error('Expert manifest and package.json must use the same name and version.');
}

const modules = join(expert, 'node_modules');
const sdk = join(modules, '@coco-vexel/coco-office');
const sdkVersion = JSON.parse(await readFile(join(sdk, 'package.json'), 'utf8')).version;
if (sdkVersion !== packageInfo.dependencies['@coco-vexel/coco-office']) {
  throw new Error(`Unexpected Coco Office SDK ${sdkVersion}. Run npm ci before building.`);
}

const { outputFiles: [bundle] } = await build({
  absWorkingDir: expert,
  entryPoints: ['src/document.mjs'],
  outfile: 'run.mjs',
  write: false,
  bundle: true,
  platform: 'node',
  target: 'node22.12',
  format: 'esm',
  alias: {
    ...Object.fromEntries(['excel', 'word', 'ppt', 'pack'].map(module => [
      `@coco-vexel/coco-office/${module}`, join(sdk, `dist/${module}.js`),
    ])),
    jszip: join(modules, 'jszip/lib/index.js'),
  },
  banner: { js: 'import { createRequire as cocoCreateRequire } from "node:module"; const require = cocoCreateRequire(import.meta.url);' },
});

const skill = 'skills/coco-document-codeplan';
const scripts = `${skill}/scripts`;
const files = new Map();
for (const file of [manifestPath, 'agents/coco-document-expert.md', 'README.md', `${skill}/SKILL.md`, `${scripts}/run.sh`]) {
  files.set(file, await readFile(join(expert, file)));
}
files.set('avatars/coco.png', await readFile(resolve(expert, '../../../../docs/assets/brand-logo.png')));
const windowsLauncher = await readFile(join(expert, scripts, 'run.cmd'), 'utf8');
files.set(`${scripts}/run.cmd`, windowsLauncher.replace(/\r?\n/g, '\r\n'));
files.set(`${scripts}/run.mjs`, bundle.contents);
files.set(`${scripts}/SDK-LICENSE`, await readFile(join(sdk, 'LICENSE')));
files.set(`${scripts}/THIRD_PARTY_NOTICES.md`, await readFile(join(sdk, 'THIRD_PARTY_NOTICES.md')));

const output = resolve(process.argv[2] ?? join(expert, 'dist'));
const marketplace = join(output, 'local-marketplace');
const plugin = join(marketplace, manifest.name);
const zip = new JSZip();
const folder = zip.folder(manifest.name);
for (const [file, contents] of files) {
  const mode = file.endsWith('.sh') ? 0o755 : 0o644;
  const path = join(plugin, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents, { mode });
  folder.file(file, contents, { unixPermissions: mode });
}

const marketplaceManifest = {
  name: 'coco-document-local',
  owner: { name: 'Coco Office' },
  plugins: [{ name: manifest.name, source: `./${manifest.name}`, version: manifest.version, description: manifest.description }],
};
const marketplaceDir = join(marketplace, '.codebuddy-plugin');
await mkdir(marketplaceDir, { recursive: true });
await writeFile(join(marketplaceDir, 'marketplace.json'), JSON.stringify(marketplaceManifest, null, 2) + '\n');

const archive = join(output, `${manifest.name}-${manifest.version}.zip`);
await writeFile(archive, await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'DEFLATE' }));
console.log(archive);
console.log(marketplace);
