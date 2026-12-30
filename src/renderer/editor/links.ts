import { modKey } from '../app/keyLabel'
import { syntaxTree } from '@codemirror/language'
import { EditorSelection, type EditorState, type Extension, type TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { enclosing } from './language'
import { asUrl, linkDestination } from './text'

function cleanTarget(raw: string): string {
  const url = raw.replace(/^<|>$/g, '').replace(/\\([!-/:-@[-`{-~])/g, '$1')
  if (/^www\./i.test(url)) return `https://${url}`
  return /^[^\s/:@]+@[^\s/:@]+$/.test(url) ? `mailto:${url}` : url
}

const normalizeLabel = (label: string): string => label.replace(/^\[|\]$/g, '').trim().replace(/\s+/g, ' ').toLowerCase()

function definitionOf(state: EditorState, label: string): string | null {
  let target: string | null = null
  syntaxTree(state).iterate({
    enter: ({ name, node }) => {
      if (target !== null) return false
      if (name !== 'LinkReference') return name !== 'Paragraph'
      const own = node.getChild('LinkLabel')
      const url = node.getChild('URL')
      if (own && url && normalizeLabel(state.sliceDoc(own.from, own.to)) === label) target = state.sliceDoc(url.from, url.to)
      return false
    }
  })
  return target === null ? null : cleanTarget(target)
}

/** Target of the link, image or bare URL at a position. */
export function hrefAt(state: EditorState, pos: number): string | null {
  const node = enclosing(state, pos, pos, /^(Link|Image|Autolink|URL|LinkReference)$/)
  if (!node) return null
  const owner = node.name === 'URL' && /^(Link|Image|Autolink|LinkReference)$/.test(node.parent?.name ?? '') ? node.parent! : node
  const url = owner.name === 'URL' ? owner : owner.getChild('URL')
  if (url) return cleanTarget(state.sliceDoc(url.from, url.to))
  const label = owner.getChild('LinkLabel')
  const marks = owner.getChildren('LinkMark')
  let text = label ? state.sliceDoc(label.from, label.to) : ''
  if (!text.replace(/[[\]]/g, '') && marks.length >= 2) text = state.sliceDoc(marks[0].to, marks[1].from)
  return definitionOf(state, normalizeLabel(text))
}

const NOT_LINKABLE = /^(Link|Image|URL|Autolink|InlineCode|FencedCode|CodeBlock|Frontmatter|InlineMath|BlockMath|HTMLTag|LinkReference)$/

/** Pasting a URL over selected text links the text. Null means a normal paste. */
export function pasteLink(state: EditorState, clipboard: string): TransactionSpec | null {
  const url = asUrl(clipboard)
  const { ranges } = state.selection
  if (!url) return null
  const linkable = ranges.every((r) => {
    const text = state.sliceDoc(r.from, r.to)
    return text.trim() && !text.includes('\n') && !asUrl(text) && !enclosing(state, r.from, r.to, NOT_LINKABLE)
  })
  if (!linkable) return null
  const spec = state.changeByRange((r) => {
    const insert = `[${state.sliceDoc(r.from, r.to)}](${linkDestination(url)})`
    return { changes: { from: r.from, to: r.to, insert }, range: EditorSelection.cursor(r.from + insert.length) }
  })
  return { ...spec, scrollIntoView: true, userEvent: 'input.paste' }
}

export function followLinks(open: (href: string) => void): Extension {
  const showPointer = (event: MouseEvent | KeyboardEvent, view: EditorView): void => {
    view.dom.classList.toggle('md-follow', modKey(event))
  }
  return [
    EditorView.domEventObservers({ mousemove: showPointer, keydown: showPointer, keyup: showPointer }),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        if (!modKey(event) || event.button !== 0 || event.shiftKey || event.altKey) return false
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
        const href = pos === null ? null : hrefAt(view.state, pos)
        if (!href) return false
        open(href)
        return true
      }
    })
  ]
}
