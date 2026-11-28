import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {installedReader} from '../../scripts/start-local-reader.mjs';

test('the local launcher pairs a cached model with the projector from its own manifest', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cueveris-reader-cache-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const manifests = join(root, 'manifests/registry.ollama.ai/library/qwen3.5');
  const blobs = join(root, 'blobs');
  await Promise.all([mkdir(manifests, {recursive:true}), mkdir(blobs)]);
  const layers = ['model','projector'].map((kind,i) => ({
    mediaType:'application/vnd.ollama.image.' + kind, digest:'sha256:' + String(i+1).repeat(64),
  }));
  const paths = layers.map(layer => join(blobs, layer.digest.replace(':','-')));
  await writeFile(join(manifests,'4b-q4_K_M'), JSON.stringify({layers}));
  await writeFile(paths[0], 'model fixture');
  assert.deepEqual(installedReader(root), []);
  await writeFile(paths[1], 'projector fixture');
  assert.deepEqual(installedReader(root), paths);
});
