import { createHash } from 'node:crypto';
import { mkdir, readFile, copyFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageAdvancedHandwriting } from './install-handwriting-pack.mjs';
import { TROCR_REVISION } from '../assets/handwriting/trocr-pack.mjs';

/** Stage the installed runtime and verified checkpoint together. No network is needed for this step. */
export async function stageHandwritingAssets(assetBaseDirectory) {
  const destination = join(assetBaseDirectory, 'handwriting');
  const modelDirectory = fileURLToPath(new URL('../assets/handwriting/', import.meta.url));
  const runtimeDirectory = dirname(createRequire(import.meta.url).resolve('onnxruntime-web/wasm'));
  const name = 'en_PP-OCRv5_mobile_rec.onnx';
  const modelPath = join(modelDirectory, name);
  const digest = createHash('sha256')
    .update(await readFile(modelPath))
    .digest('hex');
  if (digest !== 'b5f833dfc5d0eb71da397b4efa06ebeee9b431b690a47d6af40d77d8eabc557f') {
    throw new Error('The packaged handwriting model failed its SHA-256 check.');
  }
  const detector = 'PP-OCRv5_mobile_det.onnx';
  const detectorHash = createHash('sha256').update(await readFile(join(modelDirectory,detector))).digest('hex');
  if (detectorHash !== 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d') throw Error('The paper detector failed its SHA-256 check.');
  await mkdir(destination, { recursive: true });
  await Promise.all([
    ...[name, detector, 'LICENSE', 'NOTICE', 'ONNX-Runtime-LICENSE', 'ONNX-Runtime-ThirdPartyNotices.txt'].map((file) =>
      copyFile(join(modelDirectory, file), join(destination, file)),
    ),
    ...['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'].map((file) =>
      copyFile(join(runtimeDirectory, file), join(destination, file)),
    ),
  ]);
  const advanced = await stageAdvancedHandwriting(destination, process.env.CUEVERIS_TROCR_CACHE || undefined);
  await writeFile(
    join(destination, 'capabilities.json'),
    JSON.stringify({ trocr: advanced ? TROCR_REVISION : null }),
  );
}
