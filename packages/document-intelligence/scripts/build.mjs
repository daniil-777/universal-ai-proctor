import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const run = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], {cwd:root, stdio:'inherit'});
if (run.error) throw run.error;
if (run.status !== 0) process.exit(run.status || 1);
// Preserve the explicit public contract for the pure-JS workflow engine.
const workflow = path.join(root,'src/workflow');
await mkdir(path.join(root,'dist/workflow'),{recursive:true});
for (const file of await readdir(workflow)) {
  if (!file.endsWith('.d.ts') && !file.endsWith('.js')) continue;
  const target = path.join(root, 'dist/workflow', file);
  const pending = target + '.' + randomUUID() + '.tmp';
  try {
    await copyFile(path.join(workflow, file), pending);
    await rename(pending, target);
  } finally {
    await rm(pending, {force: true});
  }
}

// Keep a conventional npm consumer's default worker bundler viable. Vite 6
// emits downstream workers as IIFE by default and rejects dynamic split chunks.
// Bundle the document lane at publication. OCR, WASM, PDF workers and model
// weights still load from the application's static asset directory on demand.
const entry = path.join(root, 'dist/browser/documents.worker.js');
const outputs = await build({
  root, configFile: false, publicDir: false, logLevel: 'warn',
  build: {
    write: false, copyPublicDir: false, target: 'es2022', reportCompressedSize: false,
    lib: { entry: path.join(root, 'src/browser/documents.worker.js'), formats: ['es'], fileName: 'documents.worker' },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const artifacts = (Array.isArray(outputs) ? outputs : [outputs]).flatMap((result) => result.output);
if (artifacts.length !== 1 || artifacts[0].type !== 'chunk') throw new Error('Expected one standalone document worker.');
const chunk = artifacts[0];
const dependencyRoots = new Set();
for (const moduleId of Object.keys(chunk.modules)) {
  const match = moduleId.replaceAll('\0', '').match(/^(.*[/\\]node_modules[/\\](?:@[^/\\]+[/\\])?[^/\\?]+)/);
  if (match && path.isAbsolute(match[1])) dependencyRoots.add(match[1]);
}
const notices = [];
for (const dir of [...dependencyRoots].sort()) {
  const manifest = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
  if (manifest.name === '@cueveris/document-intelligence') continue;
  const filenames = (await readdir(dir)).filter((name) => /^(?:licen[sc]e|copying|notice|thirdpartynotices)(?:$|[. _-])/i.test(name));
  const contents = await Promise.all(filenames.map((name) => readFile(path.join(dir, name), 'utf8')));
  notices.push([manifest.name + ' ' + manifest.version + ' (' + (manifest.license || 'see package') + ')', ...contents].join('\n'));
}
for (const [dest, contents] of [
  [entry + '.LICENSE.txt', notices.join('\n\n') + '\n'],
  [entry, '/*! Third-party licenses: documents.worker.js.LICENSE.txt in the package distribution. */\n' + chunk.code],
]) {
  const pending = dest + '.' + randomUUID() + '.tmp';
  try { await writeFile(pending, contents); await rename(pending, dest); }
  finally { await rm(pending, {force:true}); }
}
