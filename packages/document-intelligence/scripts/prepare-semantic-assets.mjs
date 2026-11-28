import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import files from '../assets/semantic/files.json' with { type: 'json' };
import {
  MODEL_ID, MODEL_REVISION, MODEL_DIRECTORY, TRANSFORMERS_VERSION, ORT_VERSION, RUNTIME_DIRECTORY,
} from '../assets/semantic/pack.mjs';

const local = (path) => fileURLToPath(new URL(path, import.meta.url));
const require = createRequire(import.meta.url);

async function valid(path, entry) {
  if ((await stat(path).catch(() => null))?.size !== entry.bytes) return false;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex') === entry.sha256;
}

/** Publish a file only after validating its complete contents, even after an interrupted build. */
async function publish(path, entry, getSource) {
  if (await valid(path, entry)) return;
  await mkdir(dirname(path), { recursive: true });
  const temporary = path + '.' + randomUUID() + '.part';
  const hash = createHash('sha256');
  let bytes = 0;
  const verify = new Transform({
    transform(chunk, _, callback) {
      hash.update(chunk);
      bytes += chunk.length;
      callback(bytes > entry.bytes ? new Error('File exceeds its pinned size: ' + entry.file) : null, chunk);
    },
  });
  try {
    await pipeline(await getSource(), verify, createWriteStream(temporary, { flags: 'wx' }));
    if (bytes !== entry.bytes || hash.digest('hex') !== entry.sha256) {
      throw new Error('Semantic model failed its size or SHA-256 check: ' + entry.file);
    }
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function upstream(entry) {
  const url = 'https://huggingface.co/' + MODEL_ID + '/resolve/' + MODEL_REVISION + '/' + entry.file;
  let problem;
  for (let attempt = 0; attempt < 3; attempt++) {
    let response;
    try { response = await fetch(url, { signal: AbortSignal.timeout(180000) }); }
    catch (error) { problem = error; }
    if (response?.ok && response.body) return Readable.fromWeb(response.body);
    if (response) {
      problem = new Error('HTTP ' + response.status);
      await response.body?.cancel();
      if (![408, 429].includes(response.status) && response.status < 500) break;
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
  }
  throw new Error('Could not provision ' + entry.file + '. Set CUEVERIS_SEMANTIC_MODEL_DIR for an offline build.', { cause: problem });
}

async function copyAtomic(source, destination) {
  const temporary = destination + '.' + randomUUID() + '.part';
  try { await copyFile(source, temporary); await rename(temporary, destination); }
  finally { await rm(temporary, { force: true }); }
}

/**
 * Install assets used by the worker on demand. Build-time network access only retrieves
 * fixed public files. An explicit source directory is authoritative for air-gapped builds.
 */
export async function prepareSemanticAssets(assetBaseDirectory, {
  modelDirectory = process.env.CUEVERIS_SEMANTIC_MODEL_DIR,
  cacheDirectory = process.env.CUEVERIS_SEMANTIC_CACHE || local('../.cache/semantic/'),
} = {}) {
  const base = join(resolve(assetBaseDirectory), 'semantic');
  const checkpoint = join(base, MODEL_DIRECTORY);
  const runtime = join(base, RUNTIME_DIRECTORY);
  await Promise.all([mkdir(runtime, { recursive: true }), mkdir(checkpoint, { recursive: true })]);

  // The ONNX javascript in transformers.min.js is statically linked. A sibling package
  // used by a different reader can have an incompatible WASM ABI.
  const transformers = dirname(dirname(require.resolve('@huggingface/transformers')));
  const ort = dirname(dirname(createRequire(join(transformers, 'package.json')).resolve('onnxruntime-web/wasm')));
  const version = async (root) => JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
  if ((await version(transformers)) !== TRANSFORMERS_VERSION || (await version(ort)) !== ORT_VERSION) {
    throw new Error('The semantic reader requires Transformers.js ' + TRANSFORMERS_VERSION + ' and its ONNX Runtime Web ' + ORT_VERSION + '.');
  }
  await Promise.all([
    [join(transformers, 'dist', 'transformers.min.js'), join(runtime, 'transformers.min.js')],
    ...['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'].map((file) =>
      [join(ort, 'dist', file), join(runtime, file)]),
    [local('../assets/semantic/NOTICE'), join(base, 'NOTICE')],
    [local('../assets/semantic/files.json'), join(base, 'files.json')],
    [join(transformers, 'LICENSE'), join(base, 'Apache-2.0.txt')],
    [local('../assets/handwriting/ONNX-Runtime-LICENSE'), join(base, 'ONNX-Runtime-LICENSE')],
    [local('../assets/handwriting/ONNX-Runtime-ThirdPartyNotices.txt'), join(base, 'ONNX-Runtime-ThirdPartyNotices.txt')],
  ].map(([from, to]) => copyAtomic(from, to)));

  // Small concurrency bounds simultaneous downloads, file handles and transient disk use.
  for (let i = 0; i < files.length; i += 3) {
    const writes = await Promise.allSettled(files.slice(i, i + 3).map(async (entry) => {
      await publish(join(checkpoint, entry.file), entry, async () => {
        if (modelDirectory) return createReadStream(join(modelDirectory, entry.file));
        const cached = join(cacheDirectory, MODEL_REVISION, entry.file);
        await publish(cached, entry, () => upstream(entry));
        return createReadStream(cached);
      });
    }));
    const failed = writes.find((write) => write.status === 'rejected');
    if (failed) throw failed.reason;
  }
  return base;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw new Error('Usage: node scripts/prepare-semantic-assets.mjs <document-reader asset directory>');
  console.log('Staged semantic reader in ' + await prepareSemanticAssets(process.argv[2]));
}
