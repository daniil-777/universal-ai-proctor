/**
 * Where the Studio is served: at the root by `docsight serve`, or under a path such as /docsight/ when a host
 * application's proxy serves it (hosted mode, docs/HOSTED.md).
 *
 * The service writes that path into index.html as `<base href="…">`, and the build uses relative asset URLs, so one
 * build works under any path. Every URL the Studio makes (API calls, event streams, page images, its own pages)
 * starts with `BASE_PATH`.
 */

/** The path of the `<base>` element without its trailing slash: "" at the root, "/docsight" under a proxy. */
export function basePath(doc: Pick<Document, 'querySelector'> | undefined = typeof document === 'undefined' ? undefined : document): string {
  const href = doc?.querySelector('base')?.getAttribute('href')
  if (!href || !href.startsWith('/') || href.startsWith('//')) return ''
  return href.replace(/\/+$/, '')
}

export const BASE_PATH = basePath()

/** A path of the service or the Studio (`/v1/voice`, `/ask`) as the browser must ask for it. */
export function withBase(path: string, base: string = BASE_PATH): string {
  return `${base}${path}`
}

/** A path of the page as the Studio's routes know it, without the base: `/docsight/design` → `/design`. */
export function withoutBase(pathname: string, base: string = BASE_PATH): string {
  return base && (pathname === base || pathname.startsWith(`${base}/`)) ? pathname.slice(base.length) || '/' : pathname
}

/**
 * Where to send the browser when the service says it needs a signed-in account: the problem's `meta.signin_url`, if
 * it is on this site. Returns null for any other answer, so a reply can never send the browser to another site.
 */
export function signInTarget(problem: unknown, here: string): string | null {
  if (typeof problem !== 'object' || problem === null) return null
  const { code, meta } = problem as { code?: unknown; meta?: { signin_url?: unknown } }
  const url = meta?.signin_url
  if (code !== 'api.signin_required' || typeof url !== 'string' || !url) return null
  try {
    const target = new URL(url, here)
    return target.origin === new URL(here).origin ? target.href : null
  } catch {
    return null
  }
}
