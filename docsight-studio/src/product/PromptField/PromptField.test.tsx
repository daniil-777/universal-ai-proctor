import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { VoiceStatus } from '@/api/types'
import { SnackbarHost } from '@/components/Snackbar'
import type { VoiceDeps } from '@/hooks/useVoiceInput'
import { resetStores } from '@/test/render'
import { fakeVoice, VOICE_READY, type VoiceFakeOptions } from '@/test/voiceFakes'

import type { AttachedItem } from './files'
import { PromptField } from './PromptField'
import { VOICE_LANGUAGE_KEY, useVoiceLanguage } from './voiceLanguage'
// What GET /v1/voice answers, recorded by tests/e2e/test_api_voice_consent.py from the real service.
import serverSamples from './voiceStatus.samples.json'

const EXAMPLES = [
  { id: 'markdown', label: 'Convert to Markdown', text: 'Convert everything to Markdown and keep the tables.' },
  { id: 'invoices', label: 'Invoice fields and totals', text: 'Extract invoice number, date and total from every invoice.' },
]

function Harness({ deps, onSubmit, initial = '' }: { deps: VoiceDeps; onSubmit: () => void; initial?: string }) {
  const [value, setValue] = useState(initial)
  const [items, setItems] = useState<AttachedItem[]>([])
  const [language, setLanguage] = useVoiceLanguage()
  return (
    <>
      <PromptField
        label="What do you want from these documents?"
        placeholder="Describe what you need"
        value={value}
        onChange={setValue}
        items={items}
        onItemsChange={setItems}
        onSubmit={onSubmit}
        language={language}
        onLanguageChange={setLanguage}
        examples={EXAMPLES}
        voiceDeps={deps}
      />
      <SnackbarHost />
    </>
  )
}

function mount(options: VoiceFakeOptions & { initial?: string } = {}) {
  const voice = fakeVoice(options)
  const onSubmit = vi.fn()
  const { unmount } = render(<Harness deps={voice.deps} onSubmit={onSubmit} initial={options.initial} />)
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'What do you want from these documents?' })
  return { ...voice, onSubmit, field, unmount }
}

const plan = () => screen.getByRole('button', { name: 'Plan' })
const pdf = (name: string, size = 2048) => new File(['x'.repeat(size)], name, { type: 'application/pdf' })

beforeEach(() => resetStores())

describe('PromptField: the request', () => {
  it('is one named text box that grows with what is typed', async () => {
    const { field } = mount()
    expect(field).toHaveAttribute('placeholder', 'Describe what you need')
    await userEvent.type(field, 'Extract the totals')
    expect(field).toHaveValue('Extract the totals')
    expect(field).toHaveAccessibleDescription(/Ctrl\+Enter/)
  })

  it('plans only when there is something to plan, by button or Ctrl+Enter', async () => {
    const { field, onSubmit } = mount()
    expect(plan()).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(plan())
    await userEvent.type(field, '{Control>}{Enter}{/Control}')
    expect(onSubmit).not.toHaveBeenCalled()

    await userEvent.type(field, 'Convert everything')
    expect(plan()).not.toHaveAttribute('aria-disabled')
    await userEvent.click(plan())
    expect(onSubmit).toHaveBeenCalledTimes(1)
    await userEvent.type(field, '{Control>}{Enter}{/Control}')
    expect(onSubmit).toHaveBeenCalledTimes(2)
  })

  it('Enter alone adds a line and never submits', async () => {
    const { field, onSubmit } = mount()
    await userEvent.type(field, 'one{Enter}two')
    expect(field).toHaveValue('one\ntwo')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('an example chip fills in its full request; replacing typed text can be undone', async () => {
    const { field, onSubmit } = mount()
    await userEvent.click(screen.getByRole('button', { name: 'Invoice fields and totals' }))
    expect(field).toHaveValue('Extract invoice number, date and total from every invoice.')
    expect(field).toHaveFocus()
    expect(onSubmit).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Convert to Markdown' }))
    expect(field).toHaveValue('Convert everything to Markdown and keep the tables.')
    await userEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'Undo' }))
    expect(field).toHaveValue('Extract invoice number, date and total from every invoice.')
  })
})

describe('PromptField: documents', () => {
  it('invites a drop while nothing is attached, and shows what a drag would do', () => {
    mount()
    expect(screen.getByText('Drop files or a folder here.')).toBeInTheDocument()
    const zone = screen.getByText('Drop files or a folder here.').closest('[class*="rounded-xl"]')!
    fireEvent.dragEnter(zone, { dataTransfer: { types: ['Files'], files: [], items: [] } })
    expect(screen.getByText('Drop to add documents')).toBeInTheDocument()
    fireEvent.dragLeave(zone, { dataTransfer: { types: ['Files'], files: [], items: [] } })
    expect(screen.queryByText('Drop to add documents')).not.toBeInTheDocument()
  })

  it('ignores a drag that carries no files', () => {
    mount()
    const zone = screen.getByText('Drop files or a folder here.').closest('[class*="rounded-xl"]')!
    fireEvent.dragEnter(zone, { dataTransfer: { types: ['text/plain'], files: [], items: [] } })
    expect(screen.queryByText('Drop to add documents')).not.toBeInTheDocument()
  })

  it('attaches dropped files as chips with their size, enables Plan, and removes them again', async () => {
    mount()
    const zone = screen.getByText('Drop files or a folder here.').closest('[class*="rounded-xl"]')!
    fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [pdf('invoice_07.pdf'), pdf('scan_0113.jpg', 4096)], items: [] } })
    const list = await screen.findByRole('list', { name: 'Attached documents' })
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['invoice_07.pdf2 KB', 'scan_0113.jpg4 KB'])
    expect(plan()).not.toHaveAttribute('aria-disabled')
    await userEvent.click(screen.getByRole('button', { name: 'Remove invoice_07.pdf' }))
    expect(within(screen.getByRole('list', { name: 'Attached documents' })).getAllByRole('listitem')).toHaveLength(1)
  })

  it('attaches files chosen with the file picker', async () => {
    mount()
    await userEvent.upload(screen.getByLabelText('Files from this computer', { selector: 'input' }), [pdf('a.pdf'), pdf('b.pdf')])
    expect(within(screen.getByRole('list', { name: 'Attached documents' })).getAllByRole('listitem')).toHaveLength(2)
  })

  it('takes a folder the server can read, as a path', async () => {
    mount()
    await userEvent.click(screen.getByRole('button', { name: 'Add documents' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'A folder the server can read' }))
    const dialog = screen.getByRole('dialog', { name: 'Add a folder on the server' })
    const path = within(dialog).getByRole('textbox', { name: 'Folder path' })
    expect(path).toHaveFocus()
    expect(within(dialog).getByRole('button', { name: 'Add folder' })).toBeDisabled()
    await userEvent.type(path, '/srv/inbox/2026-03{Enter}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Attached documents' })).toHaveTextContent('/srv/inbox/2026-03on the server')
  })
})

describe('PromptField: dictation', () => {
  it('records, transcribes and inserts the text at the cursor for the person to edit; it never submits', async () => {
    const { field, onSubmit, requests, track } = mount({ initial: 'Hello world', transcript: ' big ' })
    field.focus()
    field.setSelectionRange(5, 5)
    await userEvent.click(await screen.findByRole('button', { name: 'Dictate' }))

    expect(await screen.findByText('Recording')).toBeInTheDocument()
    expect(screen.getByRole('meter', { name: 'Input level' })).toBeInTheDocument()
    expect(screen.getByRole('timer', { name: 'Recording time' })).toHaveTextContent(/^0:0\d$/)
    expect(screen.queryByRole('button', { name: 'Plan' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(field).toHaveValue('Hello big world'))
    await waitFor(() => expect(field.selectionStart).toBe(9))
    expect(field).toHaveFocus()
    expect(onSubmit).not.toHaveBeenCalled()
    expect(track.stop).toHaveBeenCalled()

    const upload = requests.find((request) => request.url === '/v1/voice/transcriptions')!
    expect(upload.method).toBe('POST')
    expect((upload.body as FormData).get('language')).toBe('auto')
    expect((upload.body as FormData).get('file')).toBeInstanceOf(File)
  })

  it('Esc cancels a recording: nothing is uploaded, nothing is inserted', async () => {
    const { field, requests, track } = mount({ initial: 'Keep me' })
    await userEvent.click(await screen.findByRole('button', { name: 'Dictate' }))
    await screen.findByText('Recording')
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: 'Dictate' })).toBeInTheDocument()
    expect(track.stop).toHaveBeenCalled()
    expect(requests.some((request) => request.url === '/v1/voice/transcriptions')).toBe(false)
    expect(field).toHaveValue('Keep me')
  })

  it('the Cancel button does the same', async () => {
    const { requests } = mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Dictate' }))
    await screen.findByText('Recording')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByRole('button', { name: 'Dictate' })).toBeInTheDocument()
    expect(requests.some((request) => request.url === '/v1/voice/transcriptions')).toBe(false)
  })

  it('sends the language chosen on the language chip', async () => {
    const { requests } = mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Dictation language: Auto' }))
    const choices = within(screen.getByRole('menu', { name: 'Dictation language' })).getAllByRole('menuitemradio')
    expect(choices.map((choice) => choice.textContent)).toEqual(['Auto', 'English', 'Deutsch', 'Français', 'Italiano'])
    await userEvent.click(choices[2]!)
    expect(screen.getByRole('button', { name: 'Dictation language: Deutsch' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    await screen.findByText('Recording')
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(requests.some((request) => request.url === '/v1/voice/transcriptions')).toBe(true))
    expect((requests.find((request) => request.url === '/v1/voice/transcriptions')!.body as FormData).get('language')).toBe('de')
  })

  it('starts from the language picked last, kept in localStorage, and Auto stays a choice', async () => {
    const first = mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Dictation language: Auto' }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Italiano' }))
    expect(localStorage.getItem(VOICE_LANGUAGE_KEY)).toBe('it')
    first.unmount()

    const { requests } = mount() // the next visit
    expect(await screen.findByRole('button', { name: 'Dictation language: Italiano' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    await screen.findByText('Recording')
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(requests.some((request) => request.url === '/v1/voice/transcriptions')).toBe(true))
    expect((requests.find((request) => request.url === '/v1/voice/transcriptions')!.body as FormData).get('language')).toBe('it')

    await userEvent.click(screen.getByRole('button', { name: 'Dictation language: Italiano' }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Auto' }))
    expect(localStorage.getItem(VOICE_LANGUAGE_KEY)).toBe('auto')
  })

  it('treats a stored language that is not one of the choices as Auto', async () => {
    localStorage.setItem(VOICE_LANGUAGE_KEY, 'tlh')
    mount()
    expect(await screen.findByRole('button', { name: 'Dictation language: Auto' })).toBeInTheDocument()
  })

  it('offers only the languages the model accepts', async () => {
    mount({ status: { ...VOICE_READY, languages: ['en', 'de'] } })
    await userEvent.click(await screen.findByRole('button', { name: 'Dictation language: Auto' }))
    expect(screen.getByRole('menuitemradio', { name: 'Deutsch' })).not.toHaveAttribute('aria-disabled')
    expect(screen.getByRole('menuitemradio', { name: 'Italiano' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitemradio', { name: 'Auto' })).not.toHaveAttribute('aria-disabled')
  })

  it('when unavailable, the microphone says why and cannot start', async () => {
    const { getUserMedia } = mount({ status: { ...VOICE_READY, available: false, reason: 'The voice extra is not installed.', hint: 'pip install "docsight[voice]"' } })
    const mic = await screen.findByRole('button', { name: 'Voice input is unavailable' })
    expect(mic).toHaveAttribute('aria-disabled', 'true')
    mic.focus()
    await userEvent.keyboard('{Tab}{Shift>}{Tab}{/Shift}')
    expect(await screen.findByRole('tooltip')).toHaveTextContent('The voice extra is not installed. pip install "docsight[voice]"')
    await userEvent.click(mic)
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('a blocked microphone is explained next to the field, with a way to try again', async () => {
    const blocked = Object.assign(new Error('denied'), { name: 'NotAllowedError' })
    const getUserMedia = vi.fn().mockRejectedValueOnce(blocked).mockResolvedValue({ getTracks: () => [{ stop: () => undefined }] })
    mount({ getUserMedia })
    await userEvent.click(await screen.findByRole('button', { name: 'Dictate' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The microphone is blocked.')
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Recording')).toBeInTheDocument()
    expect(getUserMedia).toHaveBeenCalledTimes(2)
  })
})

describe('PromptField: the speech model', () => {
  const needsModel = { ...VOICE_READY, model_installed: false }
  const fromServer = serverSamples as Record<'model_missing' | 'voice_extra_missing', VoiceStatus>

  it('offers the download for the status the service sends when only the model is missing', async () => {
    expect(fromServer.model_missing).toMatchObject({ available: true, model_installed: false, model: 'whisper-large-v3-turbo' })
    const { requests, getUserMedia } = mount({ status: fromServer.model_missing })
    await userEvent.click(await screen.findByRole('button', { name: 'Dictate' }))
    const dialog = screen.getByRole('dialog', { name: 'Download the speech model?' })
    expect(dialog).toHaveTextContent('whisper-large-v3-turbo')
    expect(dialog).toHaveTextContent('1.5 GB')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Download' }))
    await waitFor(() => expect(requests.some((request) => request.url === '/v1/models/whisper-large-v3-turbo/pull' && request.method === 'POST')).toBe(true))
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('offers no download for the status the service sends without the voice extra, and says what to install', async () => {
    const { getUserMedia } = mount({ status: fromServer.voice_extra_missing })
    const mic = await screen.findByRole('button', { name: 'Voice input is unavailable' })
    mic.focus()
    await userEvent.keyboard('{Tab}{Shift>}{Tab}{/Shift}')
    expect(await screen.findByRole('tooltip')).toHaveTextContent(fromServer.voice_extra_missing.hint)
    await userEvent.click(mic)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('asks before downloading: the dialog names the model, its size, and that audio stays on this machine', async () => {
    const { requests, getUserMedia } = mount({ status: needsModel })
    await userEvent.click(await screen.findByRole('button', { name: 'Dictate' }))
    const dialog = screen.getByRole('dialog', { name: 'Download the speech model?' })
    expect(dialog).toHaveTextContent('whisper-large-v3-turbo')
    expect(dialog).toHaveTextContent('1.6 GB')
    expect(dialog).toHaveTextContent('Audio is never stored and never leaves it.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(requests.filter((request) => request.method === 'POST')).toHaveLength(0)
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('on yes it pulls the model and shows the progress; the download can be hidden and shown again', async () => {
    const pulling = { id: 'whisper-large-v3-turbo', installed: false, pulling: true, progress_bytes: 405_000_000, total_bytes: 1_620_000_000, error: null, licence: 'MIT', size_mb: 1620 }
    const { requests } = mount({ status: needsModel, model: [pulling] })
    await userEvent.click(await screen.findByRole('button', { name: 'Dictate' }))
    await userEvent.click(screen.getByRole('button', { name: 'Download' }))
    const dialog = await screen.findByRole('dialog', { name: 'Downloading the speech model' })
    expect(await within(dialog).findByText('405 MB of 1.6 GB')).toBeInTheDocument()
    expect(within(dialog).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25')
    expect(requests.filter((request) => request.url === '/v1/models/whisper-large-v3-turbo/pull' && request.method === 'POST')).toHaveLength(1)

    await userEvent.click(within(dialog).getByRole('button', { name: 'Hide' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show the download' }))
    expect(screen.getByRole('dialog', { name: 'Downloading the speech model' })).toBeInTheDocument()
  })

  it('when the model is installed the dialog closes and the microphone is ready; nothing is recorded by itself', async () => {
    let installed = false
    const { getUserMedia } = mount({
      status: () => (installed ? VOICE_READY : needsModel),
      model: [
        { id: 'whisper-large-v3-turbo', installed: false, pulling: true, progress_bytes: 1_000_000_000, total_bytes: 1_620_000_000, error: null, licence: 'MIT', size_mb: 1620 },
        { id: 'whisper-large-v3-turbo', installed: true, pulling: false, progress_bytes: 1_620_000_000, total_bytes: 1_620_000_000, error: null, licence: 'MIT', size_mb: 1620 },
      ],
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Dictate' }))
    installed = true
    await userEvent.click(screen.getByRole('button', { name: 'Download' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), { timeout: 5000 })
    expect(document.querySelector('[data-voice="idle"]')).toBeInTheDocument()
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('a failed download is explained in the dialog and can be retried', async () => {
    const { requests } = mount({ status: needsModel, model: [{ id: 'whisper-large-v3-turbo', installed: false, pulling: false, progress_bytes: 10, total_bytes: 100, error: 'No space left on device.', licence: 'MIT', size_mb: 1620 }] })
    await userEvent.click(await screen.findByRole('button', { name: 'Dictate' }))
    await userEvent.click(screen.getByRole('button', { name: 'Download' }))
    const dialog = await screen.findByRole('dialog', { name: 'The speech model could not be downloaded.' })
    expect(dialog).toHaveTextContent('No space left on device.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(requests.filter((request) => request.url.endsWith('/pull'))).toHaveLength(2))
  })
})
