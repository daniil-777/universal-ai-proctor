/**
 * Provision TrOCR once, outside document processing. Use --from <directory> for air-gapped installation.
 * The folder marker is written only after every file passes its immutable SHA-256 and size checks.
 */
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TROCR_FILES, TROCR_REVISION } from '../assets/handwriting/trocr-pack.mjs';

export const defaultPackDirectory = fileURLToPath(
  new URL('../.cache/trocr-small-handwritten/', import.meta.url),
);
export async function committedPack(source = defaultPackDirectory) {
  try {
    return (await readFile(join(source, 'revision.txt'), 'utf8')).trim() === TROCR_REVISION;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
export async function stageAdvancedHandwriting(destination, source = defaultPackDirectory) {
  if (!(await committedPack(source))) return false;
  const out = join(destination, 'trocr');
  await mkdir(out, { recursive: true });
  for (const asset of TROCR_FILES) {
    const data = await readFile(join(source, asset.file));
    if (!matches(data, asset)) throw new Error('Damaged advanced handwriting model file: ' + asset.file);
    await writeFile(join(out, asset.file), data);
  }
  await copyFile(
    fileURLToPath(new URL('../assets/handwriting/TROCR-NOTICE', import.meta.url)),
    join(out, 'NOTICE'),
  );
  await copyFile(
    fileURLToPath(new URL('../assets/handwriting/ONNX-Runtime-LICENSE', import.meta.url)),
    join(out, 'MIT-LICENSE'),
  );
  return true;
}
function matches(bytes, asset) {
  return bytes.length === asset.bytes && createHash('sha256').update(bytes).digest('hex') === asset.sha256;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2),
    fromIndex = args.indexOf('--from'),
    outIndex = args.indexOf('--output');
  if ((fromIndex >= 0 && !args[fromIndex + 1]) || (outIndex >= 0 && !args[outIndex + 1]))
    throw new Error('Provide a directory for --from and --output.');
  const cache = outIndex >= 0 ? resolve(args[outIndex + 1]) : defaultPackDirectory;
  await mkdir(cache, { recursive: true });
  for (const asset of TROCR_FILES) {
    const target = join(cache, asset.file);
    try {
      if (matches(await readFile(target), asset)) continue;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    let bytes;
    if (fromIndex >= 0) bytes = await readFile(join(resolve(args[fromIndex + 1]), asset.file));
    else {
      const url =
        'https://huggingface.co/Xenova/trocr-small-handwritten/resolve/' +
        TROCR_REVISION +
        '/' +
        asset.upstream;
      const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
      if (!response.ok)
        throw new Error('Model provisioning returned HTTP ' + response.status + ' for ' + asset.file);
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (!matches(bytes, asset))
      throw new Error('Advanced handwriting model checksum failed for ' + asset.file);
    const tmp = target + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(tmp, bytes);
      await rename(tmp, target);
    } finally {
      await rm(tmp, { force: true });
    }
  }
  await writeFile(join(cache, 'revision.txt'), TROCR_REVISION + '\n');
  console.log(
    'Installed the quantized TrOCR handwriting pack in ' +
      cache +
      '. Run the document asset preparation step to stage it.',
  );
}
