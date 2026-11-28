import { handwritingRuntime, verifiedAsset, type Runtime, type OrtSession } from './handwriting.ts';
import { clampBox, resampleLine, type PixelBox, type Raster } from './pixels.ts';
import { TROCR_FILES, TROCR_REVISION } from '../../assets/handwriting/trocr-pack.mjs';

const SIDE = 384;
interface Models {
  ort: Runtime;
  encoder: OrtSession;
  decoder: OrtSession;
  tokens: string[];
}
let cached: { directory: string; promise: Promise<Models | undefined> } | undefined;

async function open(directory: URL) {
  // Only build-time provisioning can enable a pack. Missing capabilities keep the base reader functional.
  const capabilities = await fetch(new URL('capabilities.json', directory), {
    mode: 'same-origin',
    redirect: 'error',
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (capabilities?.trocr !== TROCR_REVISION) return;
  const ort = await handwritingRuntime(directory);
  const asset = async (i: number) => {
    const entry = TROCR_FILES[i];
    return verifiedAsset(new URL('trocr/' + entry.file, directory), entry.bytes, entry.sha256);
  };
  const tokenizer = JSON.parse(new TextDecoder().decode(await asset(2)));
  const tokens: string[] = tokenizer.model.vocab.map((v: [string, number]) => v[0]);
  const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 };
  // Serial loading avoids keeping both raw graphs in memory while ORT initializes them.
  const encoder = await ort.InferenceSession.create(await asset(0), options);
  try {
    const decoder = await ort.InferenceSession.create(await asset(1), options);
    return { ort, encoder, decoder, tokens };
  } catch (error) {
    await encoder.release();
    throw error;
  }
}

function encodePixels(image: Raster, crop: PixelBox) {
  const box = clampBox(crop, image);
  if (!box) return;
  return resampleLine(image, box, SIDE, SIDE, SIDE, false);
}

/** Greedy, deterministic line transcription. The short decode budget bounds autoregressive cost on CPU. */
export async function advancedLine(image: Raster, box: PixelBox, directory: URL, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (cached && cached.directory !== directory.href)
    throw new Error('Use a fresh worker for different handwriting packs.');
  cached ??= {
    directory: directory.href,
    promise: open(directory).catch((error) => {
      cached = undefined;
      throw error;
    }),
  };
  const models = await cached.promise;
  signal?.throwIfAborted();
  if (!models) return;
  const pixels = encodePixels(image, box);
  if (!pixels) return;
  const { ort, encoder, decoder, tokens } = models;
  const imageTensor = new ort.Tensor('float32', pixels, [1, 3, SIDE, SIDE]);
  const features = (await encoder.run({ pixel_values: imageTensor }, ['last_hidden_state']))
    .last_hidden_state;
  const ids = [2],
    pieces = [];
  let sumConfidence = 0;
  for (let step = 0; step < 40; step++) {
    // Yield so cancellation/clicks can reach a single-threaded device between token evaluations.
    await new Promise((resolve) => setTimeout(resolve, 0));
    signal?.throwIfAborted();
    const input = new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]);
    const { logits } = await decoder.run({ input_ids: input, encoder_hidden_states: features }, ['logits']);
    const width = logits.dims[2],
      start = logits.data.length - width;
    let id = 0,
      peak = -Infinity;
    for (let k = 0; k < width; k++)
      if (logits.data[start + k] > peak) {
        peak = logits.data[start + k];
        id = k;
      }
    if (id === 2) {
      // The pinned English XLM-R tokenizer enables clean_up_tokenization_spaces.
      const text = pieces
        .join('')
        .replaceAll('▁', ' ')
        .trim()
        .replace(/ ([.?!,])/g, '$1')
        .replaceAll(" ' ", "'")
        .replace(/ (n't|'m|'s|'ve|'re)\b/g, '$1');
      const confidence = pieces.length ? sumConfidence / pieces.length : 0;
      if (confidence >= 0.45 && /[\p{L}\p{N}]/u.test(text)) return { text, confidence };
      return;
    }
    if (id < 4 || !tokens[id] || (ids.length >= 3 && ids.slice(-3).every((i) => i === id))) return;
    let partition = 0;
    for (let k = 0; k < width; k++) partition += Math.exp(logits.data[start + k] - peak);
    sumConfidence += 1 / partition;
    pieces.push(tokens[id]);
    ids.push(id);
  }
  // A cutoff may omit the final word or criterion. Return only EOS-terminated lines.
}
