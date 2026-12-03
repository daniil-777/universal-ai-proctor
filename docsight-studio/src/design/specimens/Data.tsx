import { useMemo, useState } from 'react'

import { Card } from '@/components/Card'
import { ConfidenceBar } from '@/components/ConfidenceBar'
import { DataGrid, FieldCell, type GridColumn } from '@/components/DataGrid'
import { JsonView } from '@/components/JsonView'
import { KeyboardHint } from '@/components/KeyboardHint'
import { CircularProgress, LinearProgress } from '@/components/Progress'
import { SplitPane } from '@/components/SplitPane'
import { fieldStatusMeta, type FieldStatus } from '@/components/status'
import { StatusChip } from '@/components/StatusChip'
import { useLocale, useT } from '@/i18n'
import { formatNumber } from '@/lib/format'

import { Row, Specimen } from '../Specimen'

interface DemoRow {
  id: number
  document: string
  supplier: string
  total: number
  status: FieldStatus
  confidence: number | null
}

const SUPPLIERS = ['Alpenglow Logistik AG', 'Meridian Laborbedarf GmbH', 'Brightwater Consulting Ltd', 'Studio Verde S.r.l.', 'Cartonnage Lémanique SA']
const STATUS_CYCLE: FieldStatus[] = ['ok', 'ok', 'ok', 'ok', 'flagged', 'ok', 'ok', 'rejected', 'ok', 'ok', 'missing', 'ok', 'corrected']

function demoRows(count: number): DemoRow[] {
  return Array.from({ length: count }, (_, index) => {
    const status = STATUS_CYCLE[index % STATUS_CYCLE.length]!
    return {
      id: index + 1,
      document: `invoice_${String(index + 1).padStart(5, '0')}.pdf`,
      supplier: SUPPLIERS[index % SUPPLIERS.length]!,
      total: Math.round((120 + ((index * 7919) % 98_000) / 7) * 100) / 100,
      status,
      confidence: status === 'missing' ? null : status === 'ok' ? 0.97 : status === 'corrected' ? 1 : status === 'flagged' ? 0.74 : 0.31,
    }
  })
}

/** Progress and dense data: progress indicators, confidence, split panes, JSON and the 10,000-row grid. */
export function DataSpecimens() {
  const t = useT()
  const locale = useLocale()
  const rows = useMemo(() => demoRows(10_000), [])
  const [cell, setCell] = useState<{ rowId: string; columnId: string } | null>(null)

  const columns = useMemo<Array<GridColumn<DemoRow>>>(
    () => [
      { id: 'id', header: '#', width: 72, align: 'end', value: (row) => row.id },
      { id: 'document', header: t('results.column.document'), width: 200, grow: 1, mono: true, value: (row) => row.document },
      { id: 'supplier', header: 'supplier', width: 220, grow: 1, value: (row) => row.supplier },
      {
        id: 'total',
        header: 'total',
        width: 140,
        align: 'end',
        value: (row) => (row.status === 'missing' ? null : row.total),
        tone: (row) => fieldStatusMeta[row.status].tone,
        cell: (row) => <FieldCell text={row.status === 'missing' ? null : formatNumber(row.total, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} status={row.status} confidence={row.confidence} align="end" />,
      },
      { id: 'status', header: t('design.sample.status'), width: 132, value: (row) => row.status, cell: (row) => <StatusChip status={row.status} variant="plain" /> },
      { id: 'confidence', header: t('confidence.label'), width: 150, value: (row) => row.confidence, cell: (row) => <ConfidenceBar value={row.confidence} tone={fieldStatusMeta[row.status].tone} showValue className="w-full" /> },
    ],
    [t, locale],
  )


  return (
    <>
      <Specimen title="LinearProgress · CircularProgress · ConfidenceBar · KeyboardHint" note={t('design.note.progress')}>
        <div className="flex flex-col gap-4">
          <LinearProgress value={0.62} label={t('review.progress.label')} />
          <LinearProgress label={t('voice.transcribing')} />
          <Row>
            <CircularProgress value={0.25} label={t('common.loading')} />
            <CircularProgress value={0.8} label={t('common.loading')} />
            <CircularProgress label={t('common.loading')} />
            <CircularProgress size={22} label={t('common.loading')} />
          </Row>
          <div className="grid max-w-md grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2">
            <StatusChip status="ok" variant="plain" />
            <ConfidenceBar value={0.97} tone="success" showValue />
            <StatusChip status="flagged" variant="plain" />
            <ConfidenceBar value={0.74} tone="warning" showValue />
            <StatusChip status="rejected" variant="plain" />
            <ConfidenceBar value={0.31} tone="error" showValue />
            <span className="text-body-sm text-on-surface-variant">{t('confidence.none')}</span>
            <ConfidenceBar value={null} showValue />
          </div>
          <Row>
            <KeyboardHint keys="A" label={t('review.accept')} />
            <KeyboardHint keys={[t('key.ctrl'), t('key.enter')]} label={t('prompt.plan')} />
            <KeyboardHint keys={['J', 'K']} label={t('review.hint.move')} />
            <KeyboardHint keys="/" label={t('shortcuts.search')} />
          </Row>
        </div>
      </Specimen>

      <Specimen title="SplitPane" note={t('design.note.split')}>
        <Card className="h-44 overflow-hidden">
          <SplitPane
            defaultSize={180}
            min={120}
            max={320}
            label={t('inspect.resize.documents')}
            start={<div className="h-full bg-surface-container-low p-4 text-body-sm text-on-surface-variant">{t('inspect.documents')}</div>}
            end={
              <SplitPane
                orientation="vertical"
                fixed="end"
                defaultSize={64}
                min={40}
                max={120}
                label={t('inspect.resize.detail')}
                start={<div className="h-full p-4 text-body-sm text-on-surface-variant">{t('nav.inspect')}</div>}
                end={<div className="h-full bg-surface-container-low p-4 text-body-sm text-on-surface-variant">{t('inspect.selection')}</div>}
              />
            }
          />
        </Card>
      </Specimen>

      <Specimen title="JsonView">
        <Card className="max-h-64 overflow-auto p-4">
          <JsonView
            label={t('inspect.tab.json')}
            value={{
              id: 'p0003-e017',
              kind: 'table',
              page: 3,
              bbox: { x0: 0.0887, y0: 0.2851, x1: 0.9113, y1: 0.4356 },
              confidence: 0.71,
              source: 'ocr',
              handwritten: false,
              continued_from: null,
              provenance: { engine: 'table.ruled', engine_version: '0.1.0', level: 1 },
              cells: [
                { row: 0, col: 0, text: 'Pos', header: true },
                { row: 0, col: 1, text: 'Description', header: true },
              ],
            }}
          />
        </Card>
      </Specimen>

      <Specimen title="DataGrid" note={t('design.note.grid', { count: formatNumber(rows.length, locale) })} wide>
        <Card className="h-[380px] overflow-hidden">
          <DataGrid label={t('design.sample.grid')} columns={columns} rows={rows} getRowId={(row) => String(row.id)} selected={cell} onCellActivate={(row, column) => setCell({ rowId: String(row.id), columnId: column.id })} />
        </Card>
      </Specimen>
    </>
  )
}
