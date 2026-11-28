import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Reuse an explicitly identified, already installed Ollama model and its matching vision projector. */
export function installedReader(directory) {
  for (const tag of ['4b-q4_K_M', '4b']) {
    const manifest = join(directory, 'manifests', 'registry.ollama.ai', 'library', 'qwen3.5', tag);
    if (!existsSync(manifest)) continue;
    const {layers} = JSON.parse(readFileSync(manifest, 'utf8'));
    const pathFor = kind => {
      const digest = layers.find(layer => layer.mediaType === 'application/vnd.ollama.image.' + kind)?.digest;
      if (!/^sha256:[0-9a-f]{64}$/.test(digest ?? '')) return undefined;
      const blob = join(directory, 'blobs', digest.replace(':', '-'));
      return existsSync(blob) ? blob : undefined;
    };
    const model = pathFor('model'), projector = pathFor('projector');
    if (model && projector) return [model, projector];
  }
  return [];
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const supplied = process.argv.slice(2);
  const [model, projector] = supplied.length ? supplied : installedReader(process.env.OLLAMA_MODELS || join(homedir(), '.ollama', 'models'));
  if (!model || !existsSync(model) || (projector && !existsSync(projector))) {
    console.error('Provide a local GGUF and optional vision projector, or install an Ollama Qwen3.5 4B model first.\nUsage: node scripts/start-local-reader.mjs [model.gguf [mmproj.gguf]]');
    process.exit(1);
  }
  const args = ['--model', resolve(model), '--host', '127.0.0.1', '--port', '8187', '--alias', 'cueveris-reader',
    '--cors-origins', process.env.LLAMA_ARG_CORS_ORIGINS || 'localhost', '--no-cors-credentials', '--ctx-size', '4096', '--parallel', '1'];
  if (projector) args.push('--mmproj', resolve(projector));
  const child = spawn('llama-server', args, {stdio:'inherit'});
  child.once('error', error => { console.error(error.message); process.exitCode = 1; });
  child.once('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => child.kill(signal));
}
