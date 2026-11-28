import { cp, mkdir, readdir, realpath, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stageHandwritingAssets } from './stage-handwriting-assets.mjs';
import { prepareSemanticAssets } from './prepare-semantic-assets.mjs';

const require = createRequire(import.meta.url);
const packageDir = (name) => dirname(require.resolve(name + '/package.json'));

// Each reader receives explicit same-origin URLs. Missing assets must surface as a
// local deployment error; the browser must never fall back to vendor CDNs.
export async function prepareDocumentAssets(destination) {
  const out = resolve(destination);
  const pdf = packageDir('pdfjs-dist'),
    tess = packageDir('tesseract.js'),
    core = packageDir('tesseract.js-core');
  await Promise.all(
    ['pdf', 'ocr', 'languages', 'licenses'].map((dir) => mkdir(join(out, dir), { recursive: true })),
  );
  const files = [
    [fileURLToPath(new URL('../assets/ocr/NOTICE', import.meta.url)), 'licenses/tesseract-language-models-NOTICE.txt'],
    [join(pdf, 'build/pdf.worker.min.mjs'), 'pdf/pdf.worker.min.mjs'],
    [join(pdf, 'LICENSE'), 'licenses/pdfjs.txt'],
    [join(tess, 'dist/worker.min.js'), 'ocr/worker.min.js'],
    [join(tess, 'LICENSE.md'), 'licenses/tesseract-js.txt'],
    [join(core, 'LICENSE'), 'licenses/tesseract-core.txt'],
  ];
  const workerLicense = fileURLToPath(new URL('../dist/browser/documents.worker.js.LICENSE.txt', import.meta.url));
  if (await stat(workerLicense).catch(() => undefined)) {
    files.push([workerLicense, 'licenses/document-worker-LICENSE.txt']);
  }
  for (const file of await readdir(core)) {
    if (/^tesseract-core.*-lstm\.wasm\.js$/.test(file)) files.push([join(core, file), 'ocr/' + file]);
  }
  for (const language of ['eng', 'deu', 'fra', 'ita', 'spa']) {
    const file = language + '.traineddata.gz';
    files.push([
      join(packageDir('@tesseract.js-data/' + language), '4.0.0_best_int', file),
      'languages/' + file,
    ]);
  }
  for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    await mkdir(join(out, 'pdf', dir), { recursive: true });
    for (const entry of await readdir(join(pdf, dir), { withFileTypes: true })) {
      if (entry.isFile()) files.push([join(pdf, dir, entry.name), 'pdf/' + dir + '/' + entry.name]);
    }
  }
  // Bounded parallel reads avoid hundreds of serial cloud-drive hydrations on a developer's machine.
  for (let i = 0; i < files.length; i += 16) {
    await Promise.all(
      files.slice(i, i + 16).map(async ([source, target]) => {
        const path = join(out, target);
        const [old, current] = await Promise.all([stat(path).catch(() => undefined), stat(source)]);
        if (!old || old.size !== current.size || old.mtimeMs < current.mtimeMs) await cp(source, path);
      }),
    );
  }
  await Promise.all([stageHandwritingAssets(out), prepareSemanticAssets(out)]);
  return out;
}

// A workspace or package manager can expose the executable through a symlink.
const entry = process.argv[1] && await realpath(process.argv[1]).catch(() => undefined);
if (entry && pathToFileURL(entry).href === import.meta.url) {
  if (!process.argv[2])
    throw new Error('Usage: node ' + basename(fileURLToPath(import.meta.url)) + ' <public/document-readers>');
  console.log('Staged local document readers in ' + (await prepareDocumentAssets(process.argv[2])));
}
