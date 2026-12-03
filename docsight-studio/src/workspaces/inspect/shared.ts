import type { IconName } from '@/icons/Icon'

export function fileIcon(mediaType: string): IconName {
  if (mediaType === 'application/pdf') return 'picture_as_pdf'
  if (mediaType.startsWith('image/')) return 'image'
  return 'description'
}
