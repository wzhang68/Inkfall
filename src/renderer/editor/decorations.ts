import { syntaxTree } from '@codemirror/language'
import { Prec, type Range } from '@codemirror/state'
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { TAB_SIZE, columns, parseLine } from './lines'

/*
 * Block styling. Only visible lines are decorated. Syntax colours come from the highlighter in language.ts;
 * this adds what needs whole lines or boxes: heading sizes, backgrounds, quote bars, hanging indents.
 */

const inlineCode = Decoration.mark({ class: 'md-code' })
const prefixMark = Decoration.mark({ class: 'md-prefix' })
const MAX_HANG = 40

interface LineInfo {
  classes: string[]
  quoteDepth: number
  isItem: boolean
  verbatim: boolean
}

/** Block node name → class for each of its lines. Nothing inside these is Markdown. */
const VERBATIM_CLASS: Record<string, string> = {
  FencedCode: 'md-codeblock',
  CodeBlock: 'md-codeblock',
  Frontmatter: 'md-frontmatter',
  BlockMath: 'md-codeblock md-mathblock',
  CommentBlock: 'md-comment'
}

function decorate(view: EditorView): DecorationSet {
  const { doc } = view.state
  const tree = syntaxTree(view.state)
  const result: Range<Decoration>[] = []
  const infos = new Map<number, LineInfo>()

  const infoAt = (lineFrom: number): LineInfo => {
    let info = infos.get(lineFrom)
    if (!info) infos.set(lineFrom, (info = { classes: [], quoteDepth: 0, isItem: false, verbatim: false }))
    return info
  }

  for (const visible of view.visibleRanges) {
    const from = doc.lineAt(visible.from).from
    const to = doc.lineAt(visible.to).to

    const eachLine = (nodeFrom: number, nodeTo: number, f: (info: LineInfo, isFirst: boolean, isLast: boolean) => void): void => {
      // Some nodes include the line break after their last line.
      const end = nodeTo > nodeFrom && doc.sliceString(nodeTo - 1, nodeTo) === '\n' ? nodeTo - 1 : nodeTo
      const stop = Math.min(end, to)
      for (let pos = Math.max(nodeFrom, from); pos <= stop; ) {
        const line = doc.lineAt(pos)
        f(infoAt(line.from), line.from <= nodeFrom, line.to >= end)
        pos = line.to + 1
      }
    }

    tree.iterate({
      from,
      to,
      enter(ref) {
        const { name } = ref
        const verbatim = VERBATIM_CLASS[name]
        if (verbatim) {
          eachLine(ref.from, ref.to, (info, isFirst, isLast) => {
            info.verbatim = true
            info.classes.push(verbatim)
            if (isFirst) info.classes.push('md-first')
            if (isLast) info.classes.push('md-last')
          })
          return false
        }
        const heading = /^(ATX|Setext)Heading(\d)$/.exec(name)
        if (heading) {
          // "Text\n-" is a heading to the parser, but usually a list that is just being started.
          if (heading[1] === 'Setext' && /(^|\n)[ >]*-[ \t]*$/.test(doc.sliceString(Math.max(ref.from, ref.to - 200), ref.to))) return
          eachLine(ref.from, ref.to, (info) => info.classes.push('md-heading', `md-h${heading[2]}`))
        } else if (name === 'Blockquote') {
          eachLine(ref.from, ref.to, (info) => info.quoteDepth++)
        } else if (name === 'Table') {
          eachLine(ref.from, ref.to, (info, isFirst) => info.classes.push(isFirst ? 'md-table md-table-head' : 'md-table'))
        } else if (name === 'HorizontalRule') {
          infoAt(doc.lineAt(ref.from).from).classes.push('md-hr')
        } else if (name === 'ListMark') {
          infoAt(doc.lineAt(ref.from).from).isItem = true
        } else if (name === 'TaskMarker') {
          if (/x/i.test(doc.sliceString(ref.from, ref.to))) infoAt(doc.lineAt(ref.from).from).classes.push('md-done')
        } else if (name === 'InlineCode') {
          result.push(inlineCode.range(ref.from, ref.to))
        }
        return undefined
      }
    })

    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos)
      pos = line.to + 1
      const info = infoAt(line.from)
      const { classes } = info
      if (info.quoteDepth) classes.push('md-quote')

      const parts = parseLine(line.text)
      const base = (info.quoteDepth ? parts.quote.length : 0) + (info.quoteDepth || !parts.quote ? parts.indent.length : 0)
      const checkbox = parts.check === null ? 0 : parts.gap.length + '[ ] '.length
      const prefix = info.isItem && !info.verbatim ? base + parts.marker.length + (checkbox || parts.gap.length) : base
      const text = line.text.slice(0, Math.min(prefix, line.length))
      const hang = columns(text)
      let attributes: Record<string, string> | undefined
      if (text && hang <= MAX_HANG && !(info.verbatim && text.includes('\t'))) {
        attributes = { style: `--hang:${hang}` }
        classes.push('md-hanging')
        if (!info.verbatim) {
          result.push(prefixMark.range(line.from, line.from + text.length))
          for (let i = text.indexOf('\t'); i >= 0; i = text.indexOf('\t', i + 1)) {
            const width = TAB_SIZE - (columns(text.slice(0, i)) % TAB_SIZE)
            const tab = Decoration.mark({ class: 'md-tab', attributes: { style: `--cells:${width}` } })
            result.push(tab.range(line.from + i, line.from + i + 1))
          }
        }
      }
      if (classes.length) {
        result.push(Decoration.line({ class: [...new Set(classes)].join(' '), attributes }).range(line.from))
      }
    }
  }
  return Decoration.set(result, true)
}

// Low precedence makes these the outer elements, so that the highlighter's spans do not cut them into pieces.
export const blockStyles = Prec.low(
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = decorate(view)
      }
      update(update: ViewUpdate): void {
        if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
          this.decorations = decorate(update.view)
        }
      }
    },
    { decorations: (plugin) => plugin.decorations }
  )
)
