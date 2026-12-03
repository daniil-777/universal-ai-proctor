import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'

import type { VoiceLanguage } from '@/api/types'
import { Button, IconButton } from '@/components/Button'
import { AssistChip } from '@/components/Chip'
import { Dialog } from '@/components/Dialog'
import { KeyboardHint } from '@/components/KeyboardHint'
import { Menu, MenuItem } from '@/components/Menu'
import { LinearProgress } from '@/components/Progress'
import { snackbar } from '@/components/snackbarStore'
import { TextField } from '@/components/TextField'
import { Tooltip } from '@/components/Tooltip'
import { useVoiceInput, type VoiceDeps, type VoiceInput } from '@/hooks/useVoiceInput'
import { useT } from '@/i18n'
import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'
import { useDomId } from '@/lib/ids'
import { insertAtCursor } from '@/lib/insertAtCursor'

import { Attachments } from './Attachments'
import { itemFromPath, itemsFromDrop, itemsFromPicked, type AttachedItem } from './files'
import { LanguageChip, MicButton, RecordingBar } from './VoiceControls'
import { voiceErrorText } from './voiceText'

export interface ExampleRequest {
  id: string
  /** Short text on the chip. */
  label: string
  /** The full request put into the field. */
  text: string
}

interface SharedProps {
  /** Names the text box: "What do you want from these documents?" */
  label: string
  placeholder: string
  value: string
  onChange: (value: string) => void
  items: AttachedItem[]
  onItemsChange: (items: AttachedItem[]) => void
  /** The primary action, "Plan". Only ever called by the person: a click or Ctrl/Cmd+Enter. */
  onSubmit: () => void
  /** A plan is being made. */
  busy?: boolean
  /** The primary action when it is not "Plan": against the live service before M07 it starts the job. */
  submit?: { label: string; hint: string; icon: IconName }
  language: VoiceLanguage
  onLanguageChange: (language: VoiceLanguage) => void
  examples?: readonly ExampleRequest[]
  /** Whether a folder on the server can be named. The browser-only build reads only files picked or dropped here. */
  serverPaths?: boolean
  className?: string
}

export interface PromptFieldViewProps extends SharedProps {
  voice: VoiceInput
  textareaRef?: RefObject<HTMLTextAreaElement | null>
}

const MAX_HEIGHT = 320

/**
 * The request field, without its own state: text, attached documents, dictation controls, the primary action
 * and the example chips. `PromptField` below wires it to the voice hook; the gallery renders this view with
 * fixed voice states.
 */
export function PromptFieldView({
  label,
  placeholder,
  value,
  onChange,
  items,
  onItemsChange,
  onSubmit,
  busy = false,
  submit,
  language,
  onLanguageChange,
  examples = [],
  serverPaths = true,
  voice,
  textareaRef,
  className,
}: PromptFieldViewProps) {
  const t = useT()
  const ownRef = useRef<HTMLTextAreaElement>(null)
  const areaRef = textareaRef ?? ownRef
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const [dragging, setDragging] = useState(false)
  const [pathOpen, setPathOpen] = useState(false)
  const [path, setPath] = useState('')
  const hintId = useDomId('prompt-hint')
  const status = voice.state.status
  const capturing = status === 'recording' || status === 'requesting' || status === 'transcribing'
  const canSubmit = (value.trim().length > 0 || items.length > 0) && !busy && !capturing

  // Grow with the text, up to a limit; then scroll inside.
  useLayoutEffect(() => {
    const area = areaRef.current
    if (!area) return
    area.style.height = 'auto'
    area.style.height = `${Math.min(area.scrollHeight, MAX_HEIGHT)}px`
  }, [value, areaRef])

  // Esc cancels a recording or a transcription from anywhere on the page.
  useEffect(() => {
    if (!capturing) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        voice.cancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [capturing, voice])

  const add = (added: AttachedItem[]) => {
    if (added.length > 0) onItemsChange([...items, ...added])
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      if (canSubmit) onSubmit()
    }
  }

  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files')
  const onDragEnter = (event: DragEvent) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    dragDepth.current += 1
    setDragging(true)
  }
  const onDragLeave = (event: DragEvent) => {
    if (!hasFiles(event)) return
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragging(false)
  }
  const onDrop = (event: DragEvent) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    void itemsFromDrop(event.dataTransfer).then(add)
  }

  const applyExample = (example: ExampleRequest) => {
    const previous = value
    onChange(example.text)
    areaRef.current?.focus()
    if (previous.trim() && previous !== example.text) {
      snackbar.show(t('prompt.exampleReplaced'), { action: { label: t('common.undo'), onAction: () => onChange(previous) } })
    }
  }

  const addPath = () => {
    const trimmed = path.trim()
    if (!trimmed) return
    add([itemFromPath(trimmed)])
    setPath('')
    setPathOpen(false)
  }

  return (
    <div className={cx('flex flex-col gap-4', className)}>
      <div
        className={cx(
          'relative flex flex-col rounded-xl bg-surface-container-low transition-shadow duration-short4 ease-standard',
          'shadow-[inset_0_0_0_1px_var(--md-sys-color-outline-variant)] focus-within:shadow-[inset_0_0_0_2px_var(--md-sys-color-primary)]',
        )}
        data-dragging={dragging ? 'true' : undefined}
        onDragEnter={onDragEnter}
        onDragOver={(event) => {
          if (hasFiles(event)) event.preventDefault()
        }}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <Attachments items={items} onRemove={(id) => onItemsChange(items.filter((item) => item.id !== id))} onBrowseFiles={() => fileInput.current?.click()} onBrowseFolder={() => folderInput.current?.click()} />

        <textarea
          ref={areaRef}
          rows={2}
          aria-label={label}
          aria-describedby={hintId}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          className="block w-full resize-none border-0 bg-transparent px-5 pb-1 pt-4 text-body-lg text-on-surface outline-none placeholder:text-on-surface-variant"
        />
        <span id={hintId} className="visually-hidden">
          {submit?.hint ?? t('prompt.submitHint')}
        </span>

        {voice.state.status === 'error' && voice.state.retry !== 'pull' && (
          <div className="mx-4 mb-1 flex items-center gap-2 rounded-md bg-error-container py-1 pl-3 pr-1 text-on-error-container" role="alert" data-voice="error">
            <Icon name="error" filled />
            <span className="min-w-0 flex-1 py-1.5 text-body-md">{voiceErrorText(voice.state, t)}</span>
            <Button size="sm" className="!text-on-error-container" onClick={voice.retry}>
              {t('common.retry')}
            </Button>
            <IconButton icon="close" size="sm" label={t('common.dismiss')} className="!text-on-error-container" onClick={voice.cancel} />
          </div>
        )}

        <div className="flex min-h-14 items-center gap-1 px-2 pb-2 pt-1">
          {status === 'recording' ? (
            <div className="flex min-w-0 flex-1 items-center pl-3 pr-1">
              <RecordingBar voice={voice} />
            </div>
          ) : status === 'transcribing' ? (
            <div className="flex min-w-0 flex-1 items-center gap-3 pl-3 pr-1" data-voice="transcribing">
              <Icon name="graphic_eq" className="text-primary" />
              <span className="text-body-md text-on-surface" role="status">
                {t('voice.transcribing')}
              </span>
              <span className="flex-1" />
              <Button size="sm" onClick={voice.cancel}>
                {t('common.cancel')}
              </Button>
            </div>
          ) : (
            <>
              <Menu
                label={t('prompt.attach')}
                placement="top-start"
                trigger={(props) => <IconButton icon="attach_file" label={t('prompt.attach')} tooltipPlacement="top" {...props} />}
              >
                <MenuItem icon="upload_file" onSelect={() => fileInput.current?.click()}>
                  {t('prompt.attach.files')}
                </MenuItem>
                <MenuItem icon="drive_folder_upload" onSelect={() => folderInput.current?.click()}>
                  {t('prompt.attach.folder')}
                </MenuItem>
                {serverPaths && (
                  <MenuItem icon="folder_open" onSelect={() => setPathOpen(true)}>
                    {t('prompt.attach.path')}
                  </MenuItem>
                )}
              </Menu>
              <MicButton voice={voice} />
              <LanguageChip value={language} onChange={onLanguageChange} supported={voice.languages} disabled={status === 'unavailable'} />
              {status === 'requesting' && (
                <span className="ml-2 truncate text-body-sm text-on-surface-variant" role="status">
                  {t('voice.requesting.hint')}
                </span>
              )}
              <span className="flex-1" />
              <KeyboardHint keys={[t('key.ctrl'), t('key.enter')]} className="mr-2 max-md:hidden" />
              <Tooltip content={canSubmit || busy ? '' : t('prompt.plan.disabled')} placement="top">
                <Button variant="filled" icon={submit?.icon ?? 'route'} loading={busy} aria-disabled={!canSubmit || undefined} onClick={() => canSubmit && onSubmit()}>
                  {submit?.label ?? t('prompt.plan')}
                </Button>
              </Tooltip>
            </>
          )}
        </div>
        {status === 'transcribing' && <LinearProgress label={t('voice.transcribing')} className="absolute inset-x-6 bottom-0 !w-auto" />}

        {dragging && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-3 rounded-xl border-2 border-dashed border-primary bg-primary-container/90 text-title-md text-on-primary-container">
            <Icon name="upload_file" size={24} />
            {t('prompt.drop.active')}
          </div>
        )}
      </div>

      {examples.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="px-1 text-label-md text-on-surface-variant" id={`${hintId}-examples`}>
            {t('prompt.examples')}
          </span>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0" aria-labelledby={`${hintId}-examples`}>
            {examples.map((example) => (
              <li key={example.id}>
                <Tooltip content={example.text} placement="bottom">
                  <AssistChip onClick={() => applyExample(example)}>{example.label}</AssistChip>
                </Tooltip>
              </li>
            ))}
          </ul>
        </div>
      )}

      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        aria-label={t('prompt.attach.files')}
        onChange={(event) => {
          add(itemsFromPicked(Array.from(event.target.files ?? [])))
          event.target.value = ''
        }}
      />
      <input
        ref={folderInput}
        type="file"
        multiple
        hidden
        aria-label={t('prompt.attach.folder')}
        // Non-standard but supported by every current browser; React passes unknown attributes through.
        {...{ webkitdirectory: '' }}
        onChange={(event) => {
          add(itemsFromPicked(Array.from(event.target.files ?? [])))
          event.target.value = ''
        }}
      />
      <Dialog
        open={pathOpen}
        onClose={() => setPathOpen(false)}
        icon="folder_open"
        title={t('prompt.path.title')}
        actions={
          <>
            <Button onClick={() => setPathOpen(false)}>{t('common.cancel')}</Button>
            <Button variant="filled" disabled={!path.trim()} onClick={addPath}>
              {t('prompt.path.add')}
            </Button>
          </>
        }
      >
        <p className="mb-4">{t('prompt.path.body')}</p>
        <TextField
          label={t('prompt.path.label')}
          mono
          value={path}
          data-autofocus
          onChange={(event) => setPath(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') addPath()
          }}
        />
      </Dialog>
    </div>
  )
}

export interface PromptFieldProps extends SharedProps {
  /** Browser and network access for dictation; injected so tests and the gallery can replace it. */
  voiceDeps: VoiceDeps
  /** Rendered instead of the default view; receives the same props. For tests. */
  children?: (props: PromptFieldViewProps) => ReactNode
}

/**
 * The single request field of the product. Dictated text is inserted at the cursor for the person to edit;
 * it is never submitted automatically.
 */
export function PromptField({ voiceDeps, children, ...props }: PromptFieldProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const valueRef = useRef(props.value)
  const onChangeRef = useRef(props.onChange)
  useEffect(() => {
    valueRef.current = props.value
    onChangeRef.current = props.onChange
  })

  const voice = useVoiceInput({
    language: props.language,
    deps: voiceDeps,
    onTranscript: (text) => {
      const area = textareaRef.current
      const current = valueRef.current
      const start = area?.selectionStart ?? current.length
      const end = area?.selectionEnd ?? start
      const next = insertAtCursor(current, text, start, end)
      onChangeRef.current(next.value)
      // Put the caret after the inserted text once React has written the new value.
      requestAnimationFrame(() => {
        area?.focus()
        area?.setSelectionRange(next.cursor, next.cursor)
      })
    },
  })

  const viewProps: PromptFieldViewProps = { ...props, voice, textareaRef }
  return children ? children(viewProps) : <PromptFieldView {...viewProps} />
}
