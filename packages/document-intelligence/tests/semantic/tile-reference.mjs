/** Independent experiment using the publisher's processor and model directly inside a browser worker. */
import { MODEL_DIRECTORY, RUNTIME_DIRECTORY } from '/assets/semantic/pack.mjs';

self.onmessage = async ({ data: blob }) => {
  try {
    const base = '/readers/semantic/';
    const runtime = new URL(base + RUNTIME_DIRECTORY + '/', location.href);
    const t = await import(new URL('transformers.min.js', runtime));
    t.env.allowRemoteModels = false;
    t.env.allowLocalModels = true;
    t.env.localModelPath = base;
    t.env.useWasmCache = false;
    t.env.fetch = (url, options) => {
      const path = new URL(url, location.href);
      if (path.origin !== location.origin || !path.pathname.startsWith(base)) throw new Error('External reference-model asset');
      return fetch(path, { ...options, mode: 'same-origin', redirect: 'error' });
    };
    const wasm = t.env.backends.onnx.wasm;
    wasm.numThreads = 1; wasm.proxy = false;
    wasm.wasmPaths = {
      mjs: new URL('ort-wasm-simd-threaded.asyncify.mjs', runtime).href,
      wasm: new URL('ort-wasm-simd-threaded.asyncify.wasm', runtime).href,
    };
    const start = performance.now();
    const [model, processor] = await Promise.all([
      t.Idefics3ForConditionalGeneration.from_pretrained(MODEL_DIRECTORY, {
        device: 'webgpu', dtype: { embed_tokens: 'int8', decoder_model_merged: 'q4', vision_encoder: 'q4' }, local_files_only: true,
      }),
      t.AutoProcessor.from_pretrained(MODEL_DIRECTORY, { local_files_only: true }),
    ]);
    const loadingMs = Math.round(performance.now() - start);
    const bitmap = await createImageBitmap(blob);
    const context = new OffscreenCanvas(512, 512).getContext('2d');
    context.fillStyle = 'white'; context.fillRect(0, 0, 512, 512);
    const scale = 512 / Math.max(bitmap.width, bitmap.height);
    const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
    context.drawImage(bitmap, (512 - w) / 2, (512 - h) / 2, w, h);
    bitmap.close();
    const photo = new t.RawImage(context.getImageData(0, 0, 512, 512).data, 512, 512, 4);
    const prompt = processor.apply_chat_template([{ role: 'user', content: [
      { type: 'image' }, { type: 'text', text: 'Name the main object in this photograph. Use three words or fewer.' },
    ] }], { add_generation_prompt: true, tokenize: false });
    const trials = [];
    for (const [index, edge] of [512, 1024, 512, 1024, 1024, 512, 512, 1024].entries()) {
      processor.image_processor.size = { longest_edge: edge };
      const before = performance.now();
      const inputs = await processor(prompt, [photo], { do_image_splitting: edge > 512 });
      const preprocessed = performance.now();
      const length = inputs.input_ids.dims[1], tiles = inputs.pixel_values.dims[1];
      let answer;
      try {
        answer = await model.generate({ ...inputs, max_new_tokens: 20, do_sample: false, repetition_penalty: 1.05 });
        const decoded = processor.tokenizer.decode(Array.from(answer.data.slice(length), Number), { skip_special_tokens: true }).trim();
        trials.push({ edge, tiles, inputTokens: length, warmup: index < 2, preprocessMs: Math.round(preprocessed - before), totalMs: Math.round(performance.now() - before), answer: decoded });
      } finally {
        answer?.dispose();
        for (const value of Object.values(inputs)) if (value instanceof t.Tensor) value.dispose();
      }
    }
    await model.dispose();
    self.postMessage({ loadingMs, trials });
  } catch (error) { self.postMessage({ error: error.stack || String(error) }); }
};
