import type { MessageKey } from '@/i18n'

/** The ten example requests of spec/00-product-brief.md, as catalogue keys: a short chip label and the full request. */
export const EXAMPLE_REQUESTS: ReadonlyArray<{ id: string; label: MessageKey; text: MessageKey }> = [
  { id: 'markdown', label: 'examples.markdown.label', text: 'examples.markdown.text' },
  { id: 'invoices', label: 'examples.invoices.label', text: 'examples.invoices.text' },
  { id: 'statements', label: 'examples.statements.label', text: 'examples.statements.text' },
  { id: 'contracts', label: 'examples.contracts.label', text: 'examples.contracts.text' },
  { id: 'notebook', label: 'examples.notebook.label', text: 'examples.notebook.text' },
  { id: 'reactions', label: 'examples.reactions.label', text: 'examples.reactions.text' },
  { id: 'drawings', label: 'examples.drawings.label', text: 'examples.drawings.text' },
  { id: 'diagram', label: 'examples.diagram.label', text: 'examples.diagram.text' },
  { id: 'sort', label: 'examples.sort.label', text: 'examples.sort.text' },
  { id: 'compare', label: 'examples.compare.label', text: 'examples.compare.text' },
]
