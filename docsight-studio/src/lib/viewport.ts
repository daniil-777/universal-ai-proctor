/** True on screens narrower than 1280 px, where side panels start slimmer so the page keeps its room. */
export function isNarrowViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < 1280
}
