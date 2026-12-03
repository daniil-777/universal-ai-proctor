import type { MessageKey } from '@/i18n'
import type { IconName } from '@/icons/Icon'

export interface Destination {
  to: string
  icon: IconName
  label: MessageKey
}

/** The five workspaces of spec/09, in the order a job moves through them. */
export const DESTINATIONS: readonly Destination[] = [
  { to: '/ask', icon: 'chat_bubble', label: 'nav.ask' },
  { to: '/inspect', icon: 'frame_inspect', label: 'nav.inspect' },
  { to: '/results', icon: 'table', label: 'nav.results' },
  { to: '/review', icon: 'fact_check', label: 'nav.review' },
  { to: '/pipelines', icon: 'account_tree', label: 'nav.pipelines' },
]
