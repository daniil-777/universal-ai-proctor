import { useMemo, useState } from 'react'

import { pageImageUrl, useCurrentJob, useDocument, useDocuments } from '@/api/hooks'
import type { VoiceLanguage } from '@/api/types'
import { Banner } from '@/components/Banner'
import { Button } from '@/components/Button'
import { Card } from '@/components/Card'
import { LinearProgress } from '@/components/Progress'
import { Skeleton } from '@/components/Skeleton'
import { snackbar } from '@/components/snackbarStore'
import { useT } from '@/i18n'
import { Icon } from '@/icons/Icon'
import { naturalPageSize } from '@/lib/pageSize'
import { DESTINATIONS } from '@/product/destinations'
import { elementsToLayers, LAYER_IDS, PageViewer, type LayerId } from '@/product/PageViewer'
import { EXAMPLE_REQUESTS, MicButton, PromptFieldView, RecordingBar, type AttachedItem } from '@/product/PromptField'

import { Specimen } from '../Specimen'
import { fixedVoice, useScriptedModelPull, useScriptedVoice, VOICE_STATES } from '../voiceDemo'

const ALL_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>(['layout', 'evidence'])

/** The three product components: the shell's navigation, the request field in every voice state, the page viewer. */
export function ProductSpecimens({ scope }: { scope: string }) {
  const t = useT()
  const [request, setRequest] = useState('')
  const [items, setItems] = useState<AttachedItem[]>([{ id: 'demo-1', name: 'invoice_07.pdf', kind: 'file', size: 284_112, count: null }, { id: 'demo-2', name: 'onboarding-q1', kind: 'folder', size: 48_300_000, count: 248 }])
  const [language, setLanguage] = useState<VoiceLanguage>('auto')
  const sample = t('examples.invoices.text')
  const voice = useScriptedVoice((text) => setRequest((current) => (current ? `${current} ${text}` : text)), sample)
  const modelPull = useScriptedModelPull()
  const examples = useMemo(() => EXAMPLE_REQUESTS.map((example) => ({ id: example.id, label: t(example.label), text: t(example.text) })), [t])

  const { job } = useCurrentJob()
  const documents = useDocuments(job?.id ?? null)
  const scan = documents.data?.find((doc) => doc.media_type.startsWith('image/')) ?? documents.data?.[0] ?? null
  const document = useDocument(job?.id ?? null, scan?.doc_id ?? null, 1)
  const [layers, setLayers] = useState<ReadonlySet<LayerId>>(ALL_LAYERS)
  const [selected, setSelected] = useState<string | null>(null)
  const data = useMemo(() => elementsToLayers(document.data?.elements ?? [], 1), [document.data])

  return (
    <div className="flex flex-col gap-12">
      <div className="grid gap-x-10 gap-y-12 lg:grid-cols-[auto_minmax(0,1fr)]">
      <Specimen title="AppShell" note={t('design.note.shell')}>
        <Card className="flex w-fit flex-col gap-3 bg-background p-3">
          {DESTINATIONS.map((destination, index) => (
            <span key={destination.to} className="flex w-16 flex-col items-center gap-1 text-on-surface-variant">
              <span className={index === 1 ? 'flex h-8 w-14 items-center justify-center rounded-full bg-secondary-container text-on-secondary-container' : 'flex h-8 w-14 items-center justify-center rounded-full'}>
                <Icon name={destination.icon} filled={index === 1} size={24} />
              </span>
              <span className={index === 1 ? 'text-label-md text-on-surface' : 'text-label-md'}>{t(destination.label)}</span>
            </span>
          ))}
        </Card>
      </Specimen>

      <Specimen title={t('design.voice.title')} note={t('design.voice.note')}>
        <div className="flex flex-col">
          {VOICE_STATES.map(({ id, state }) => {
            // The consent row is live: it runs a scripted download so the dialog and its progress can be tried.
            const fixed = id === 'needs-model' ? modelPull : fixedVoice(state)
            return (
              <div key={id} className="grid min-h-14 grid-cols-[140px_minmax(0,1fr)] items-center gap-4 border-t border-outline-variant py-1 first:border-t-0">
                <span className="font-mono text-code">{id}</span>
                <div className="flex min-w-0 items-center gap-3">
                  {state.status === 'recording' ? (
                    <RecordingBar voice={fixed} />
                  ) : state.status === 'transcribing' ? (
                    <span className="flex flex-1 flex-col gap-2">
                      <span className="flex items-center gap-3">
                        <Icon name="graphic_eq" className="text-primary" />
                        {t('voice.transcribing')}
                      </span>
                      <LinearProgress label={`${scope} ${t('voice.transcribing')}`} />
                    </span>
                  ) : state.status === 'error' ? (
                    <Banner tone="error" actions={<Button size="sm">{t('common.retry')}</Button>}>
                      {t('voice.error.permissionDenied')}
                    </Banner>
                  ) : (
                    <>
                      <MicButton voice={fixed} />
                      <span className="text-body-sm text-on-surface-variant">{t(`design.voice.${state.status}`)}</span>
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </Specimen>

      </div>

      <Specimen title="PromptField" note={t('design.note.prompt')}>
        <PromptFieldView
          label={t('ask.title')}
          placeholder={t('prompt.placeholder')}
          value={request}
          onChange={setRequest}
          items={items}
          onItemsChange={setItems}
          onSubmit={() => snackbar.show(t('design.sample.planned'))}
          language={language}
          onLanguageChange={setLanguage}
          examples={examples.slice(0, 5)}
          voice={voice}
        />
      </Specimen>

      <Specimen title="PageViewer" note={t('design.note.viewer')}>
        <Card className="h-[640px] overflow-hidden">
          {scan && job ? (
            <PageViewer
              label={t('inspect.viewer.label', { name: scan.path.split('/').pop() ?? scan.path, page: 1, count: scan.page_count })}
              size={naturalPageSize(document.data?.pages[0])}
              imageUrl={(width) => pageImageUrl(job.id, scan.doc_id, 1, 'working', width)}
              page={1}
              pageCount={scan.page_count}
              data={data}
              availableLayers={LAYER_IDS}
              layers={layers}
              onLayersChange={setLayers}
              selectedId={selected}
              onSelect={setSelected}
              initialFit="page"
              loading={document.isPending}
            />
          ) : (
            <Skeleton width="100%" height="100%" />
          )}
        </Card>
      </Specimen>
    </div>
  )
}
