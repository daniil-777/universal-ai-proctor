import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react'

import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'
import { useDomId } from '@/lib/ids'
import { Portal } from '@/lib/Portal'
import type { Placement } from '@/lib/position'
import { createTypeahead } from '@/lib/typeahead'
import { useAnchored } from '@/lib/useAnchored'

/** Spread these on the element that opens the menu (a Button, IconButton or chip). */
export interface MenuTriggerProps {
  ref: Ref<HTMLButtonElement>
  id: string
  'aria-haspopup': 'menu'
  'aria-expanded': boolean
  'aria-controls': string | undefined
  onClick: (event: MouseEvent) => void
  onKeyDown: (event: KeyboardEvent) => void
}

export interface MenuProps {
  /** Names the menu for assistive technology. */
  label: string
  trigger: (props: MenuTriggerProps, state: { open: boolean }) => ReactNode
  children: ReactNode
  placement?: Placement
  className?: string
}

const MenuContext = createContext<{ close: () => void } | null>(null)

const ITEM = '[role^="menuitem"]:not([aria-disabled="true"])'

/**
 * M3 menu on the ARIA menu-button pattern. Opens on click, Enter, Space or the arrow keys; inside it the
 * arrow keys, Home, End and type-ahead move focus; Esc, Tab, a choice or a press outside closes it.
 */
export function Menu({ label, trigger, children, placement = 'bottom-start', className }: MenuProps) {
  const [open, setOpen] = useState(false)
  const baseId = useDomId('menu')
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const focusLast = useRef(false)
  const typeahead = useMemo(() => createTypeahead(), [])
  const style = useAnchored(triggerRef, menuRef, { open, placement })

  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])

  const close = (restoreFocus = true) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    const list = items()
    const checked = list.find((item) => item.getAttribute('aria-checked') === 'true')
    const target = focusLast.current ? list[list.length - 1] : (checked ?? list[0])
    ;(target ?? menuRef.current)?.focus()
    focusLast.current = false

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open])

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = items()
    const current = list.indexOf(document.activeElement as HTMLElement)
    const focus = (index: number) => list[(index + list.length) % list.length]?.focus()
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        focus(current + 1)
        break
      case 'ArrowUp':
        event.preventDefault()
        focus(current <= 0 ? list.length - 1 : current - 1)
        break
      case 'Home':
        event.preventDefault()
        focus(0)
        break
      case 'End':
        event.preventDefault()
        focus(list.length - 1)
        break
      case 'Escape':
        event.preventDefault()
        event.stopPropagation()
        close()
        break
      case 'Tab':
        close(false)
        break
      default: {
        const found = typeahead(
          event.key,
          list.map((item) => item.textContent ?? ''),
          current,
        )
        if (found >= 0) focus(found)
      }
    }
  }

  const triggerProps: MenuTriggerProps = {
    ref: triggerRef,
    id: `${baseId}-trigger`,
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    'aria-controls': open ? baseId : undefined,
    onClick: () => setOpen((value) => !value),
    onKeyDown: (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        focusLast.current = event.key === 'ArrowUp'
        setOpen(true)
      }
    },
  }

  return (
    <>
      {trigger(triggerProps, { open })}
      {open && (
        <Portal>
          <MenuContext value={{ close }}>
            <div
              ref={menuRef}
              id={baseId}
              role="menu"
              aria-label={label}
              tabIndex={-1}
              className={cx('ds-menu', className)}
              style={style}
              onKeyDown={onMenuKeyDown}
            >
              {children}
            </div>
          </MenuContext>
        </Portal>
      )}
    </>
  )
}

export interface MenuItemProps {
  children: ReactNode
  onSelect?: () => void
  icon?: IconName
  /** Shown at the end of the row: a shortcut or a short note. */
  trailing?: ReactNode
  /** Makes the item one of a single-choice set (menuitemradio) and marks whether it is the chosen one. */
  checked?: boolean
  disabled?: boolean
  /** Leave the menu open after the choice. */
  keepOpen?: boolean
}

export function MenuItem({ children, onSelect, icon, trailing, checked, disabled = false, keepOpen = false }: MenuItemProps) {
  const menu = useContext(MenuContext)
  const radio = checked !== undefined
  return (
    <button
      type="button"
      role={radio ? 'menuitemradio' : 'menuitem'}
      className="ds-menu__item ds-state"
      aria-checked={radio ? checked : undefined}
      aria-disabled={disabled || undefined}
      tabIndex={-1}
      onClick={() => {
        if (disabled) return
        onSelect?.()
        if (!keepOpen) menu?.close()
      }}
    >
      {radio ? <Icon name="check" style={{ visibility: checked ? 'visible' : 'hidden' }} /> : icon && <Icon name={icon} />}
      <span className="ds-menu__label">{children}</span>
      {trailing && <span className="ds-menu__trailing">{trailing}</span>}
    </button>
  )
}

export function MenuDivider() {
  return <hr className="ds-menu__divider" role="separator" />
}

export function MenuHeading({ children }: { children: ReactNode }) {
  return (
    <div className="ds-menu__heading" role="presentation">
      {children}
    </div>
  )
}
