import { Button } from '@/components/Button'
import { InputChip } from '@/components/Chip'
import { useLocale, useT } from '@/i18n'
import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'
import { formatBytes } from '@/lib/format'

import type { AttachedItem } from './files'

function iconFor(item: AttachedItem): IconName {
  if (item.kind !== 'file') return 'folder_open'
  const name = item.name.toLowerCase()
  if (name.endsWith('.pdf')) return 'picture_as_pdf'
  if (/\.(png|jpe?g|tiff?|webp|heic|bmp|gif)$/.test(name)) return 'image'
  return 'description'
}

export interface AttachmentsProps {
  items: readonly AttachedItem[]
  onRemove: (id: string) => void
  onBrowseFiles: () => void
  onBrowseFolder: () => void
}

/**
 * The documents of a request, at the top of the request field: an invitation to drop or browse while there
 * are none, then one chip per file, folder or server path, each with its size and a way to remove it.
 */
export function Attachments({ items, onRemove, onBrowseFiles, onBrowseFolder }: AttachmentsProps) {
  const t = useT()
  const locale = useLocale()
  return (
    <div className="px-4 pt-4">
      {items.length === 0 ? (
        <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-dashed border-outline px-4 py-2 text-on-surface-variant">
          <Icon name="upload_file" />
          <span className="text-body-md">{t('prompt.drop.hint')}</span>
          <span className="ml-auto flex flex-wrap items-center gap-1">
            <Button size="sm" onClick={onBrowseFiles}>
              {t('prompt.drop.files')}
            </Button>
            <Button size="sm" onClick={onBrowseFolder}>
              {t('prompt.drop.folder')}
            </Button>
          </span>
        </div>
      ) : (
        <ul className="m-0 flex list-none flex-wrap items-center gap-2 p-0" aria-label={t('prompt.attached')}>
          {items.map((item) => (
            <li key={item.id} className="max-w-full">
              <InputChip icon={iconFor(item)} removeLabel={item.name} title={item.name} onRemove={() => onRemove(item.id)}>
                <span className={cx(item.kind === 'path' && 'font-mono text-code')}>{item.name}</span>
                <span className="ml-2 text-body-sm font-regular text-on-surface-variant">
                  {item.kind === 'folder' ? t('prompt.fileCount', { count: item.count ?? 0 }) : item.kind === 'path' ? t('prompt.serverPath') : formatBytes(item.size ?? 0, locale)}
                </span>
              </InputChip>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
