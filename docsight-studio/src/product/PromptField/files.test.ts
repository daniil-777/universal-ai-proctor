import { describe, expect, it } from 'vitest'

import { itemFromPath, itemsFromDrop, itemsFromPicked } from './files'

const file = (name: string, size = 3, relativePath = '') => {
  const created = new File(['x'.repeat(size)], name)
  if (relativePath) Object.defineProperty(created, 'webkitRelativePath', { value: relativePath })
  return created
}

/** A fake entry tree, as webkitGetAsEntry returns it. Directories hand out their children in batches. */
function entry(name: string, children?: unknown[], size = 2): unknown {
  if (!children) return { isFile: true, isDirectory: false, name, file: (resolve: (value: File) => void) => resolve(file(name, size)) }
  let handed = 0
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => ({
      readEntries: (resolve: (batch: unknown[]) => void) => {
        const batch = children.slice(handed, handed + 2)
        handed += batch.length
        resolve(batch)
      },
    }),
  }
}

const transfer = (entries: unknown[], files: File[] = []) =>
  ({ items: entries.map((item) => ({ webkitGetAsEntry: () => item })), files }) as unknown as DataTransfer

describe('attached documents', () => {
  it('groups picked files by their top folder and keeps loose files apart', () => {
    const items = itemsFromPicked([file('a.pdf', 10, 'inbox/a.pdf'), file('b.pdf', 20, 'inbox/sub/b.pdf'), file('loose.pdf', 5)])
    expect(items.map((item) => [item.kind, item.name, item.count, item.size])).toEqual([
      ['folder', 'inbox', 2, 30],
      ['file', 'loose.pdf', null, 5],
    ])
  })

  it('walks a dropped folder to any depth, reading every batch of entries', async () => {
    const tree = entry('inbox', [entry('a.pdf'), entry('b.pdf'), entry('scans', [entry('c.jpg'), entry('d.jpg'), entry('e.jpg')])])
    const items = await itemsFromDrop(transfer([tree, entry('single.pdf', undefined, 7)]))
    expect(items.map((item) => [item.kind, item.name, item.count, item.size])).toEqual([
      ['folder', 'inbox', 5, 10],
      ['file', 'single.pdf', null, 7],
    ])
    expect(items[0]!.files!.map((dropped) => dropped.name).sort()).toEqual(['a.pdf', 'b.pdf', 'c.jpg', 'd.jpg', 'e.jpg'])
  })

  it('falls back to the flat file list where the entries API is missing', async () => {
    const items = await itemsFromDrop({ items: [], files: [file('a.pdf'), file('b.pdf')] } as unknown as DataTransfer)
    expect(items.map((item) => item.name)).toEqual(['a.pdf', 'b.pdf'])
  })

  it('represents a server path without a size: only the service knows it', () => {
    expect(itemFromPath('/srv/inbox')).toMatchObject({ kind: 'path', name: '/srv/inbox', size: null, count: null })
  })

  it('gives every item its own id', async () => {
    const items = [...itemsFromPicked([file('a.pdf'), file('a.pdf')]), itemFromPath('/x'), ...(await itemsFromDrop(transfer([entry('a.pdf')])))]
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length)
  })
})
