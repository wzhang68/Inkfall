import { isolateHistory } from '@codemirror/commands'
import { EditorSelection, type EditorState, StateEffect, StateField, type TransactionSpec } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { t } from '@shared/i18n'
import { linkDestination } from './text'

/** A place where images will be inserted once they have been saved. */
interface PendingImages {
  id: number
  pos: number
}

const addPending = StateEffect.define<PendingImages>()
const settlePending = StateEffect.define<number>()

class PlaceholderWidget extends WidgetType {
  override eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'md-image-pending'
    span.textContent = t('editor.savingImage')
    return span
  }
}
const placeholder = Decoration.widget({ widget: new PlaceholderWidget(), side: 1 })

/** Lives in the state, so positions follow all edits, also those made while the document is in the background. */
export const pendingImages = StateField.define<PendingImages[]>({
  create: () => [],
  update(pending, tr) {
    const settled = tr.effects.find((e) => e.is(settlePending))?.value
    let next = pending
    if (tr.docChanged && next.length) {
      next = next.map((p) => {
        // Text typed at the spot goes after the image. Images pasted there earlier go before it.
        const assoc = settled !== undefined && p.id > settled ? 1 : -1
        return { id: p.id, pos: tr.changes.mapPos(p.pos, assoc) }
      })
    }
    if (settled !== undefined) next = next.filter((p) => p.id !== settled)
    for (const e of tr.effects) if (e.is(addPending)) next = [...next, e.value]
    return next
  },
  provide: (field) =>
    EditorView.decorations.from(field, (pending) => Decoration.set(pending.map((p) => placeholder.range(p.pos)), true))
})

/** Replaces [from, to] with a placeholder for images that are still being saved. */
export function beginImages(state: EditorState, id: number, from: number, to: number): TransactionSpec {
  return {
    changes: { from, to },
    selection: from === to && from === state.selection.main.head ? undefined : { anchor: from },
    effects: addPending.of({ id, pos: from }),
    userEvent: 'input.paste'
  }
}

/** Null when the document was closed or reopened in the meantime. */
export function finishImages(state: EditorState, id: number, markdown: string): TransactionSpec | null {
  const pending = state.field(pendingImages).find((p) => p.id === id)
  if (!pending) return null
  const effects = settlePending.of(id)
  if (!markdown) return { effects }
  const changes = state.changes({ from: pending.pos, insert: markdown })
  const ranges = state.selection.ranges.map((r) => {
    if (r.empty) return EditorSelection.cursor(changes.mapPos(r.head, 1))
    return EditorSelection.range(changes.mapPos(r.anchor, r.anchor < r.head ? 1 : -1), changes.mapPos(r.head, r.anchor < r.head ? -1 : 1))
  })
  return {
    changes,
    selection: EditorSelection.create(ranges, state.selection.mainIndex),
    effects,
    annotations: isolateHistory.of('full'),
    userEvent: 'input.paste'
  }
}

export function imageMarkdown(fileName: string, path: string): string {
  const alt = fileName.replace(/\.[^.]+$/, '').replace(/[[\]\\]/g, '\\$&')
  return `![${alt}](${linkDestination(path)})`
}

const isImage = (file: File): boolean => file.type.startsWith('image/')

/** Images to insert for a paste. Office and browsers offer a picture of copied text as well; then the text wins. */
export function pastedImages(data: DataTransfer): File[] {
  const images = [...data.files].filter(isImage)
  if (!images.length) return []
  const text = data.getData('text/plain').trim()
  if (!text) return images
  const lines = text.split(/\r?\n/)
  // Files copied in Finder come with their names as text.
  const onlyNames = lines.every((line) => images.some((f) => line === f.name || line.endsWith(`/${f.name}`)))
  if (onlyNames) return images
  // "Copy image" in a browser: the text is at most the address or the alt text of the single <img>.
  const html = data.getData('text/html')
  if (html && lines.length === 1) {
    const { body } = new DOMParser().parseFromString(html, 'text/html')
    if (body.querySelector('img') && !body.textContent.trim()) return images
  }
  return []
}

/** Images to insert for a drop; empty as soon as anything else is dropped, which is for the app shell to open. */
export function droppedImages(data: DataTransfer): File[] {
  const files = [...data.files]
  return files.every(isImage) ? files : []
}
