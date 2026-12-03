import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { DOCSIGHT_ROUTES, checkPublishable, withBaseHref } from "./build-docsight.mjs";

test("the public path goes into the one <base href>", () => {
  const html = '<!doctype html><head><base href="/" /><link href="./assets/a.css"></head>';
  assert.equal(withBaseHref(html, "/universal-ai-proctor/docsight/"), '<!doctype html><head><base href="/universal-ai-proctor/docsight/" /><link href="./assets/a.css"></head>');
  assert.throws(() => withBaseHref("<head></head>", "/x/"), /exactly one <base href>/);
  assert.throws(() => withBaseHref('<base href="/"><base href="/">', "/x/"), /found 2/);
  for (const bad of ["docsight/", "/docsight", '/a"b/', "/a b/"]) assert.throws(() => withBaseHref('<base href="/">', bad), /Not a public path/);
});

test("every route of the Studio gets its own page", async () => {
  const routes = await readFile(new URL("../docsight-studio/src/app/routes.tsx", import.meta.url), "utf8");
  const declared = [...routes.matchAll(/path: '([a-z]+)'/g)].map((match) => match[1]);
  assert.deepEqual([...declared].sort(), [...DOCSIGHT_ROUTES].sort());
});

test("hidden files, source maps and databases are never published", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "docsight-publish-"));
  try {
    await mkdir(path.join(dir, "assets"));
    await writeFile(path.join(dir, "assets", "app.js"), "");
    await checkPublishable(dir);
    for (const name of [".DS_Store", "app.js.map", "jobs.db"]) {
      await writeFile(path.join(dir, "assets", name), "");
      await assert.rejects(checkPublishable(dir), /Refusing to publish/);
      await rm(path.join(dir, "assets", name));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
