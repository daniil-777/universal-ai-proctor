/**
 * Type-to-select for menus and list boxes: keys typed within half a second build a prefix; the next label
 * that starts with it wins. Repeating one letter cycles through the labels that start with that letter.
 */
export function createTypeahead(timeout = 500) {
  let buffer = ''
  let last = 0
  return function find(key: string, labels: readonly string[], from: number, now = Date.now()): number {
    if (key.length !== 1 || key === ' ') return -1
    buffer = now - last > timeout ? key : buffer + key
    last = now
    const cycling = buffer.length > 1 && [...buffer].every((char) => char === buffer[0])
    const needle = (cycling ? buffer[0]! : buffer).toLocaleLowerCase()
    const start = cycling || buffer.length === 1 ? from + 1 : from
    for (let step = 0; step < labels.length; step += 1) {
      const index = (start + step + labels.length) % labels.length
      if (labels[index]!.toLocaleLowerCase().startsWith(needle)) return index
    }
    return -1
  }
}
