import { commonmarkLanguage, markdown } from '@codemirror/lang-markdown'
import { yamlFrontmatter } from '@codemirror/lang-yaml'
import { HighlightStyle, ensureSyntaxTree, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import type { EditorState, Extension } from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'
import { Tag, styleTags, tags as t } from '@lezer/highlight'
import { GFM, type MarkdownConfig } from '@lezer/markdown'

const mark = Tag.define()
const linkTarget = Tag.define()
const inlineCode = Tag.define()
const listMark = Tag.define()
const math = Tag.define()

const DOLLAR = 36
const BACKSLASH = 92
const isSpace = (ch: number): boolean => ch === 32 || ch === 9 || ch === 10 || ch < 0
const isDigit = (ch: number): boolean => ch >= 48 && ch <= 57

/** `$…$` and `$$…$$`, so that underscores and asterisks in formulas are not styled as emphasis. */
const mathSyntax: MarkdownConfig = {
  defineNodes: [{ name: 'InlineMath' }, { name: 'BlockMath', block: true }, { name: 'MathMark' }],
  parseInline: [
    {
      name: 'InlineMath',
      before: 'Emphasis',
      parse(cx, next, pos) {
        if (next !== DOLLAR) return -1
        const size = cx.char(pos + 1) === DOLLAR ? 2 : 1
        const start = pos + size
        if (size === 1 && isSpace(cx.char(start))) return -1
        for (let i = start; i < cx.end; i++) {
          const ch = cx.char(i)
          if (ch === BACKSLASH) {
            i++
            continue
          }
          if (ch !== DOLLAR || i === start) continue
          if (size === 2 && cx.char(i + 1) !== DOLLAR) continue
          if (size === 1 && (isSpace(cx.char(i - 1)) || isDigit(cx.char(i + 1)))) return -1
          return cx.addElement(
            cx.elt('InlineMath', pos, i + size, [cx.elt('MathMark', pos, start), cx.elt('MathMark', i, i + size)])
          )
        }
        return -1
      }
    }
  ],
  parseBlock: [
    {
      name: 'BlockMath',
      before: 'FencedCode',
      parse(cx, line) {
        if (!line.text.startsWith('$$', line.pos)) return false
        const from = cx.lineStart + line.pos
        const marks = [cx.elt('MathMark', from, from + 2)]
        const closeAt = (minimum: number): number => {
          const text = line.text.trimEnd()
          return text.endsWith('$$') && text.length - 2 >= minimum ? text.length - 2 : -1
        }
        let close = closeAt(line.pos + 2)
        // "$$x$$ and more" is a paragraph with inline math
        if (close < 0 && line.text.indexOf('$$', line.pos + 2) >= 0) return false
        if (close >= 0) {
          marks.push(cx.elt('MathMark', cx.lineStart + close, cx.lineStart + close + 2))
          cx.nextLine()
        } else {
          // `depth` drops when a line leaves the surrounding quote or list; the built-in parsers use it too.
          while (cx.nextLine() && (line as unknown as { depth: number }).depth >= cx.depth) {
            for (const marker of line.markers) marks.push(marker)
            close = closeAt(line.pos)
            if (close < 0) continue
            marks.push(cx.elt('MathMark', cx.lineStart + close, cx.lineStart + close + 2))
            cx.nextLine()
            break
          }
        }
        cx.addElement(cx.elt('BlockMath', from, cx.prevLineEnd(), marks))
        return true
      },
      endLeaf: (_cx, line) => line.text.startsWith('$$', line.pos) && line.text.indexOf('$$', line.pos + 2) < 0
    }
  ]
}

const styles: MarkdownConfig = {
  props: [
    styleTags({
      'HeaderMark QuoteMark LinkMark EmphasisMark CodeMark HardBreak StrikethroughMark TableDelimiter': mark,
      'MathMark CodeInfo LinkLabel HorizontalRule': mark,
      'ListMark TaskMarker': listMark,
      'Link/URL Image/URL LinkReference/URL LinkTitle': linkTarget,
      'InlineCode/...': inlineCode,
      'InlineMath/... BlockMath/...': math
    })
  ]
}

const highlightStyle = HighlightStyle.define([
  { tag: t.strong, class: 'md-strong' },
  { tag: t.emphasis, class: 'md-em' },
  { tag: t.strikethrough, class: 'md-strike' },
  { tag: [t.link, t.url], class: 'md-link' },
  { tag: math, class: 'md-math' },
  { tag: inlineCode, class: 'md-code-text' },
  { tag: listMark, class: 'md-list-mark' },
  { tag: linkTarget, class: 'md-link-target' },
  { tag: mark, class: 'md-mark' },
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.tagName], class: 'syn-keyword' },
  { tag: [t.string, t.special(t.string), t.regexp, t.inserted, t.attributeValue], class: 'syn-string' },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color], class: 'syn-number' },
  { tag: t.comment, class: 'syn-comment' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.variableName)], class: 'syn-func' },
  { tag: [t.typeName, t.className, t.namespace, t.attributeName], class: 'syn-type' },
  { tag: [t.definition(t.propertyName), t.propertyName], class: 'syn-func' },
  { tag: [t.meta, t.documentMeta], class: 'syn-meta' },
  { tag: [t.deleted, t.invalid], class: 'syn-deleted' }
])

const markdownSupport = markdown({
  base: commonmarkLanguage,
  extensions: [GFM, mathSyntax, styles],
  codeLanguages: languages,
  addKeymap: false,
  completeHTMLTags: false,
  pasteURLAsLink: false
})

export const markdownExtension: Extension = [
  yamlFrontmatter({ content: markdownSupport }),
  syntaxHighlighting(highlightStyle),
  commonmarkLanguage.data.of({
    // No quotes: they are apostrophes in prose. Backticks have their own handler in typing.ts.
    closeBrackets: { brackets: ['(', '[', '{'], before: ')]}:;>，。；：、！？）】」』”' }
  })
]

const PARSE_BUDGET_MS = 60

/** Tree that covers `upto` if that is affordable; commands must not act on a stale or missing tree. */
export function treeUpTo(state: EditorState, upto: number) {
  return ensureSyntaxTree(state, upto, PARSE_BUDGET_MS) ?? syntaxTree(state)
}

/** Innermost node with one of the names that contains or touches [from, to]. */
export function enclosing(state: EditorState, from: number, to: number, names: RegExp): SyntaxNode | null {
  const tree = treeUpTo(state, to)
  for (const side of [1, -1] as const) {
    for (let node: SyntaxNode | null = tree.resolveInner(from, side); node; node = node.parent) {
      if (node.from <= from && node.to >= to && names.test(node.name)) return node
    }
  }
  return null
}

const VERBATIM = /^(FencedCode|CodeBlock|Frontmatter|BlockMath|CommentBlock)$/

/** True where Markdown syntax has no meaning. */
export function isVerbatimLine(state: EditorState, lineFrom: number): boolean {
  return enclosing(state, lineFrom, lineFrom, VERBATIM) !== null
}
