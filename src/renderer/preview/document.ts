import MarkdownIt from 'markdown-it'
import type { Token } from 'markdown-it'
import { t } from '@shared/i18n'
import { escapeHtml, markLines, markTasksAndAlerts, md, parseInline, type DocEnv, type Footnote } from './engine'
import { frontMatterLines } from './frontMatter'
import { isSelfContained, mergeOpenHtml } from './htmlBalance'
import { markerHtml, own } from './marker'
import { Slugger } from './slug'
import type { Block, BlockHeading, ParsedDocument, PlacedBlock } from './types.internal'
import type { CountWords, ExtractOutline, OutlineItem } from './types'
import { countTokens, summarize, type BlockCount } from './words'

/** Finished blocks of recent parses by key; while typing nearly every block comes from here. */
let recentBlocks = new Map<string, Block>()
let olderBlocks = new Map<string, Block>()

let lastSource: string | null = null
let lastDocument: ParsedDocument | null = null

/** Numbers each distinct set of link definitions, on which every block with a "[" depends. */
let definitionsText = ''
let definitionsVersion = 0

/** Outline, word count and preview all ask for the same text after a keystroke; it is parsed once. */
export function parseDocument(source: string): ParsedDocument {
  if (lastDocument && lastSource === source) return lastDocument
  lastDocument = parse(source)
  lastSource = source
  return lastDocument
}

/** Finished blocks contain a few words of the interface, such as the title of an alert. */
export function forgetParses(): void {
  recentBlocks = new Map()
  olderBlocks = new Map()
  lastSource = null
  lastDocument = null
}

export const extractOutline: ExtractOutline = (source) => parseDocument(source).outline

export const countWords: CountWords = (source) => {
  const { words } = parseDocument(source)
  return { ...summarize(words), paragraphs: words.paragraphs }
}

function parse(source: string): ParsedDocument {
  const src = /[\r\0]/.test(source) ? source.replace(/\r\n?/g, '\n').replaceAll('\0', '\ufffd') : source
  const lineStarts = findLineStarts(src)
  const lineCount = lineStarts.length
  const slice = (from: number, to: number) => src.slice(lineStarts[from], to < lineCount ? lineStarts[to]! - 1 : src.length)

  const env: DocEnv = {
    sourceLines: (line) => slice(line, line + 1) + '\n',
    frontMatterLines: frontMatterLines(src),
    base: 0,
    widgets: [],
    headings: []
  }
  const tokens: Token[] = []
  md.block.parse(src, md, env, tokens)

  const definitions = JSON.stringify(env.references ?? {})
  if (definitions !== definitionsText) {
    definitionsText = definitions
    definitionsVersion++
  }

  olderBlocks = recentBlocks
  recentBlocks = new Map()
  const { body, notes } = takeFootnotes(tokens)
  const placed: PlacedBlock[] = []
  for (const group of groupTokens(body, lineCount)) {
    const text = slice(group.start, group.end)
    placed.push({ block: findOrBuild(group, text, src, env), start: group.start, slugs: [] })
  }

  const outline = assignSlugs(placed)
  replaceTocs(placed, outline)
  const footnotes = buildFootnotes(notes, src, env)
  if (footnotes) placed.push(footnotes)

  return { blocks: placed, outline, lineCount, words: sumWords(placed) }
}

function findLineStarts(src: string): number[] {
  const starts = [0]
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1)
  return starts
}

interface Group {
  tokens: Token[]
  start: number
  end: number
}

function groupTokens(tokens: Token[], lineCount: number): Group[] {
  const groups: Group[] = []
  let first = 0
  tokens.forEach((token, i) => {
    if (token.level !== 0 || token.nesting === 1) return
    const map = tokens[first]!.map ?? [groups.at(-1)?.end ?? 0, groups.at(-1)?.end ?? 0]
    groups.push({ tokens: tokens.slice(first, i + 1), start: map[0], end: Math.min(map[1], lineCount) })
    first = i + 1
  })
  return mergeOpenHtml(groups)
}

function findOrBuild(group: Group, text: string, src: string, env: DocEnv): Block {
  // Footnote numbers depend on the rest of the document, and parsing the references counts them.
  const cacheable = !(env.footnotes && text.includes('[^')) && !text.includes('^[')
  if (!cacheable) return buildBlock(group, src, env, null)

  const definitions = text.includes('[') ? definitionsVersion : ''
  const key = `${group.tokens[0]!.type} ${group.tokens.length} ${definitions}\n${text}`
  const block = recentBlocks.get(key) ?? olderBlocks.get(key) ?? buildBlock(group, src, env, key)
  recentBlocks.set(key, block)
  return block
}

function buildBlock(group: Group, src: string, env: DocEnv, key: string | null): Block {
  const { tokens, start, end } = group
  env.base = start
  env.widgets = []
  env.headings = []
  markTasksAndAlerts(tokens, env)
  parseInline(tokens, src, env)
  const headings = findHeadings(tokens, start)
  markLines(tokens, env)

  const html = isTocMarker(tokens) ? TOC : md.renderer.render(tokens, md.options, env)
  return {
    key: key ?? contentKey(html, env),
    html,
    widgets: env.widgets,
    headings,
    lineCount: end - start,
    rawHtml: !isSelfContained(tokens),
    words: countTokens(tokens)
  }
}

function contentKey(html: string, env: DocEnv): string {
  return `html\n${html}\n${JSON.stringify(env.widgets)}`
}

function findHeadings(tokens: Token[], base: number): BlockHeading[] {
  const headings: BlockHeading[] = []
  tokens.forEach((token, i) => {
    if (token.type !== 'heading_open') return
    token.meta = { ...token.meta, heading: true }
    headings.push({ level: Number(token.tag.slice(1)), text: plainText(tokens[i + 1]!.children ?? []), line: token.map![0] - base })
  })
  return headings
}

function plainText(children: Token[]): string {
  let text = ''
  for (const child of children) {
    if (child.type === 'image') text += plainText(child.children ?? [])
    else if (child.type === 'softbreak' || child.type === 'hardbreak') text += ' '
    else if (['text', 'code_inline', 'emoji', 'math_inline', 'math_inline_block'].includes(child.type)) text += child.content
  }
  return text.trim()
}

function assignSlugs(placed: PlacedBlock[]): OutlineItem[] {
  const slugger = new Slugger()
  const outline: OutlineItem[] = []
  for (const { block, start, slugs } of placed) {
    for (const { level, text, line } of block.headings) {
      const slug = slugger.next(text)
      slugs.push(slug)
      outline.push({ level, text, line: start + line, slug })
    }
  }
  return outline
}

// ---- Table of contents ----

/** Placeholder until all headings of the document are known. */
const TOC = 'toc'

function isTocMarker(tokens: Token[]): boolean {
  if (tokens.length !== 3 || tokens[0]!.type !== 'paragraph_open') return false
  return /^\s*\[(?:toc|\[toc\])\]\s*$/i.test(tokens[1]!.content)
}

function replaceTocs(placed: PlacedBlock[], outline: OutlineItem[]): void {
  for (const item of placed) {
    if (item.block.html !== TOC) continue
    const html = tocHtml(outline, item.block.lineCount)
    item.block = { ...item.block, html, key: `toc\n${html}`, words: countTokens([]) }
  }
}

function tocHtml(outline: OutlineItem[], lineCount: number): string {
  const marker = markerHtml({ kind: 'line', start: 0, end: lineCount })
  if (outline.length === 0) return `<nav class="${own('md-toc')}"${marker}><p>${escapeHtml(t('preview.noHeadings'))}</p></nav>`
  let html = ''
  const open: number[] = []
  for (const { level, text, slug } of outline) {
    while (open.length > 0 && open.at(-1)! > level) {
      // Going back to a level that was skipped on the way in ("###" then "##"): stay in this list.
      if (open.length === 1 || open.at(-2)! < level) {
        open[open.length - 1] = level
        break
      }
      html += '</li></ul>'
      open.pop()
    }
    if (open.at(-1) === level) html += '</li>'
    else {
      html += '<ul>'
      open.push(level)
    }
    html += `<li><a href="#${escapeHtml(slug)}">${escapeHtml(text) || '&nbsp;'}</a>`
  }
  html += '</li></ul>'.repeat(open.length)
  return `<nav class="${own('md-toc')}"${marker}>${html}</nav>`
}

// ---- Footnotes ----

/** Separates the definitions, wherever they are nested, from the text. */
function takeFootnotes(tokens: Token[]): { body: Token[]; notes: Map<string, Token[]> } {
  const notes = new Map<string, Token[]>()
  if (!tokens.some((token) => token.type === 'footnote_reference_open')) return { body: tokens, notes }
  const body: Token[] = []
  const stack = [body]
  for (const token of tokens) {
    if (token.type === 'footnote_reference_open') {
      const definition: Token[] = []
      notes.set(String(token.meta!['label']), definition)
      stack.push(definition)
    } else if (token.type === 'footnote_reference_close') stack.pop()
    else stack.at(-1)!.push(token)
  }
  return { body, notes }
}

function buildFootnotes(notes: Map<string, Token[]>, src: string, env: DocEnv): PlacedBlock | null {
  const list = env.footnotes?.list
  if (!list) return null

  // Notes may refer to further notes, which extends the list during the loop.
  const items: Token[][] = []
  for (let i = 0; i < list.length; i++) {
    const tokens = footnoteTokens(list[i]!, notes)
    markTasksAndAlerts(tokens, env)
    parseInline(tokens, src, env)
    items.push(tokens)
  }

  const lines = items.flat().flatMap((token) => token.map ?? [])
  const start = lines.length > 0 ? lines.reduce((a, b) => Math.min(a, b)) : 0
  env.base = start
  env.widgets = []
  const html = items.map((tokens, i) => footnoteHtml(tokens, i, list[i]!.count ?? 1, env)).join('')
  const block: Block = {
    key: '',
    html: `<section class="${own('md-footnotes')}"><ol>${html}</ol></section>`,
    widgets: env.widgets,
    headings: [],
    lineCount: 0,
    rawHtml: true,
    words: countTokens(items.flat())
  }
  block.key = contentKey(block.html, env)
  return { block, start, slugs: [] }
}

function footnoteTokens(note: Footnote, notes: Map<string, Token[]>): Token[] {
  if (!note.tokens) return notes.get(note.label ?? '') ?? []
  const token = (type: string, tag: string, nesting: -1 | 0 | 1) => {
    const result = new MarkdownIt.Token(type, tag, nesting)
    result.block = true
    return result
  }
  const inline = token('inline', '', 0)
  // Parsed along with the text it appeared in; the empty content adds nothing to it.
  inline.children = note.tokens
  return [token('paragraph_open', 'p', 1), inline, token('paragraph_close', 'p', -1)]
}

function footnoteHtml(tokens: Token[], index: number, count: number, env: DocEnv): string {
  markLines(tokens, env)
  const anchors = Array.from({ length: Math.max(1, count) }, (_, subId) => {
    const anchor = new MarkdownIt.Token('footnote_anchor', '', 0)
    anchor.meta = { id: index, subId }
    return anchor
  })
  const at = tokens.at(-1)?.type === 'paragraph_close' ? tokens.length - 1 : tokens.length
  const html = md.renderer.render(tokens.toSpliced(at, 0, ...anchors), md.options, env)
  const map = tokens[0]?.map
  const marker = map ? markerHtml({ kind: 'line', start: map[0] - env.base, end: map[1] - env.base }) : ''
  return `<li id="${own(`fn:${index + 1}`)}"${marker}>${html}</li>`
}

function sumWords(placed: PlacedBlock[]): BlockCount {
  const total = countTokens([])
  for (const { block } of placed) {
    total.cjk += block.words.cjk
    total.latin += block.words.latin
    total.chars += block.words.chars
    total.punctuation += block.words.punctuation
    total.paragraphs += block.words.paragraphs
  }
  return total
}
