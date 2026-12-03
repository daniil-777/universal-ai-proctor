/** Documents attached to a request: dropped or picked files, dropped folders, or a folder path on the server. */
export interface AttachedItem {
  id: string
  name: string
  kind: 'file' | 'folder' | 'path'
  /** Total bytes; null for a server path, whose size only the service knows. */
  size: number | null
  /** Number of files inside a folder; null otherwise. */
  count: number | null
  /** The browser files to upload; absent for a server path. */
  files?: File[]
}

let counter = 0
const nextId = () => `item-${Date.now().toString(36)}-${(counter++).toString(36)}`

export function itemFromFile(file: File): AttachedItem {
  return { id: nextId(), name: file.name, kind: 'file', size: file.size, count: null, files: [file] }
}

export function itemFromFolder(name: string, files: File[]): AttachedItem {
  return { id: nextId(), name, kind: 'folder', size: files.reduce((sum, file) => sum + file.size, 0), count: files.length, files }
}

export function itemFromPath(path: string): AttachedItem {
  return { id: nextId(), name: path, kind: 'path', size: null, count: null }
}

/** Files picked with a directory input carry webkitRelativePath: group them under their top folder. */
export function itemsFromPicked(files: readonly File[]): AttachedItem[] {
  const folders = new Map<string, File[]>()
  const loose: AttachedItem[] = []
  for (const file of files) {
    const top = file.webkitRelativePath ? file.webkitRelativePath.split('/')[0] : ''
    if (top) folders.set(top, [...(folders.get(top) ?? []), file])
    else loose.push(itemFromFile(file))
  }
  return [...[...folders].map(([name, list]) => itemFromFolder(name, list)), ...loose]
}

// The File and Directory Entries API, as far as a drop needs it. Typed here because lib.dom marks it optional.
interface EntryLike {
  isFile: boolean
  isDirectory: boolean
  name: string
  file?: (resolve: (file: File) => void, reject: (error: unknown) => void) => void
  createReader?: () => { readEntries: (resolve: (entries: EntryLike[]) => void, reject: (error: unknown) => void) => void }
}

const MAX_FILES = 10_000

async function walk(entry: EntryLike, out: File[]): Promise<void> {
  if (out.length >= MAX_FILES) return
  if (entry.isFile && entry.file) {
    out.push(await new Promise<File>((resolve, reject) => entry.file!(resolve, reject)))
    return
  }
  if (!entry.isDirectory || !entry.createReader) return
  const reader = entry.createReader()
  // readEntries returns batches; an empty batch means the directory is exhausted.
  for (;;) {
    const batch = await new Promise<EntryLike[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (batch.length === 0) break
    for (const child of batch) await walk(child, out)
  }
}

/**
 * Everything in a drop: files become one item each, a folder becomes one item with the files found inside it,
 * at any depth. Falls back to the flat file list where the entries API is missing.
 */
export async function itemsFromDrop(transfer: DataTransfer): Promise<AttachedItem[]> {
  const entries: EntryLike[] = []
  for (const item of Array.from(transfer.items ?? [])) {
    const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => EntryLike | null }).webkitGetAsEntry?.()
    if (entry) entries.push(entry)
  }
  if (entries.length === 0) return Array.from(transfer.files ?? []).map(itemFromFile)
  const items: AttachedItem[] = []
  for (const entry of entries) {
    const files: File[] = []
    try {
      await walk(entry, files)
    } catch {
      continue
    }
    if (entry.isDirectory) items.push(itemFromFolder(entry.name, files))
    else if (files[0]) items.push(itemFromFile(files[0]))
  }
  return items
}
