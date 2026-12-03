// Builds the docsight Studio (docsight-studio/) as a static app that reads documents in the browser, for the
// GitHub Pages site under <base>docsight/. It uses the document readers that the main build already publishes at
// <base>document-readers/, so no reader asset is published twice.
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
export const studioRoot = path.join(root, "docsight-studio");

/** The Studio's routes (docsight-studio/src/app/routes.tsx). Pages serves <route>.html for /<route>. */
export const DOCSIGHT_ROUTES = ["ask", "inspect", "results", "review", "pipelines", "design"];

/** Writes the public path into the Studio's <base href>; the app derives its router base and API paths from it. */
export function withBaseHref(html, basePath) {
  if (!/^\/([A-Za-z0-9._~-]+\/)*$/.test(basePath)) throw new Error(`Not a public path: ${basePath}`);
  const pattern = /<base href="[^"]*"\s*\/?>/g;
  const found = html.match(pattern) ?? [];
  if (found.length !== 1) throw new Error(`The Studio's index.html must have exactly one <base href>, found ${found.length}.`);
  return html.replace(pattern, `<base href="${basePath}" />`);
}

/** Nothing private or hidden is published: dotfiles, source maps and local databases are refused. */
export async function checkPublishable(directory, base = directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (/^\.|\.(?:map|db|sqlite|rvf)$/i.test(entry.name)) throw new Error(`Refusing to publish ${path.relative(base, full)}.`);
    if (entry.isDirectory()) await checkPublishable(full, base);
  }
}

function run(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", ...options });
    child.once("error", reject);
    child.once("exit", (code, signal) => (code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} failed (${signal || code}).`))));
  });
}

/** Builds the Studio in local mode and writes it, with a page per route, to `output`. */
export async function buildDocsight({ output, basePath }) {
  const dist = path.join(studioRoot, "dist");
  await run(process.execPath, [path.join(studioRoot, "node_modules/vite/bin/vite.js"), "build"], {
    cwd: studioRoot,
    env: { ...process.env, VITE_DOCSIGHT_API: "local" },
  });
  await checkPublishable(dist);
  await rm(output, { recursive: true, force: true });
  await mkdir(path.dirname(output), { recursive: true });
  await cp(dist, output, { recursive: true });
  const page = withBaseHref(await readFile(path.join(output, "index.html"), "utf8"), basePath);
  await writeFile(path.join(output, "index.html"), page);
  for (const route of DOCSIGHT_ROUTES) await writeFile(path.join(output, `${route}.html`), page);
  return output;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [output = path.join(root, ".pages-dist/docsight"), basePath = "/universal-ai-proctor/docsight/"] = process.argv.slice(2);
  console.log(`docsight Studio built in ${await buildDocsight({ output: path.resolve(output), basePath })}`);
}
