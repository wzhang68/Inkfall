import MarkdownIt from 'markdown-it'
import type { Env, MarkdownIt as Engine, RendererRule, StateBlock, StateCore, StateInline, Token } from 'markdown-it'
import { full as emoji } from 'markdown-it-emoji'
import footnote from 'markdown-it-footnote'
import katexModule from '@vscode/markdown-it-katex'
import { t } from '@shared/i18n'
import { cjkEmphasis } from './cjkEmphasis'
import { parseFrontMatter } from './frontMatter'
import { markerHtml, own } from './marker'
import { isTaskLine } from './tasks'
import type { BlockHeading, Widget } from './types.internal'

export interface Footnote {
  label?: string
  /** number of references; missing for inline footnotes */
  count?: number
  /** inline footnotes only: ^[text] */
  tokens?: Token[]
}

/** State of one parse, shared by all rules. */
export interface DocEnv extends Env {
  sourceLines: (line: number) => string
  frontMatterLines: number
  footnotes?: { refs: Record<string, number>; list?: Footnote[] }
  /** the block being rendered */
  base: number
  widgets: Widget[]
  headings: BlockHeading[]
}

const CJK_CHAR = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u3000-\\u303f\\uff00-\\uffef]'
const CJK_START = new RegExp(`^${CJK_CHAR}`, 'u')
const CJK_END = new RegExp(`${CJK_CHAR}$`, 'u')

type AlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution'
const ALERT_MARKER = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i

// The package is CommonJS; depending on the bundler the default import is the module or the function.
const katexSyntax = ((katexModule as unknown as { default?: typeof katexModule }).default ?? katexModule) as typeof katexModule

export const md = createEngine()
export const { escapeHtml } = md.utils

function createEngine() {
  const engine = new MarkdownIt({ html: true, linkify: true })
  engine.use(footnote).use(emoji, { shortcuts: {} })
  katexSyntax(engine)
  engine.use(cjkEmphasis)

  // Links are kept exactly as written: they are resolved by the app and exported as in the source.
  engine.normalizeLink = (url) => url
  const isSafeLink = engine.validateLink.bind(engine)
  engine.validateLink = (url) => /^\s*file:/i.test(url) || isSafeLink(url)
  configureLinkify(engine)

  engine.block.ruler.before('table', 'front_matter', frontMatterRule)
  guardMathBlock(engine)
  engine.inline.ruler.before('math_inline_block', 'dollar_text', dollarTextRule)

  // document.ts runs the block parser itself and orders footnotes its own way.
  engine.core.ruler.disable(['normalize', 'block', 'footnote_tail'])

  Object.assign(engine.renderer.rules, createRendererRules(engine))
  return engine
}

/** GFM autolinks: explicit schemes, "www." and e-mail. "README.md" is not a link to Moldova. */
function configureLinkify(engine: Engine): void {
  engine.linkify.set({ fuzzyLink: false, fuzzyEmail: true })
  engine.linkify.add('www.', {
    validate(text: string, pos: number) {
      const rest = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s<>"'()，。；：！？、）】》”’]*/i.exec(text.slice(pos, pos + 2048))
      return rest ? rest[0].replace(/[?!.,:*_~;]+$/, '').length : 0
    },
    normalize(match) {
      match.url = `http://${match.url}`
    }
  })
}

function frontMatterRule(state: StateBlock, startLine: number, _endLine: number, silent: boolean): boolean {
  const count = (state.env as DocEnv).frontMatterLines
  if (startLine !== 0 || state.level !== 0 || !count) return false
  if (silent) return true
  const token = state.push('front_matter', '', 0)
  token.map = [0, count]
  token.content = state.getLines(1, count - 1, 0, false)
  state.line = count
  return true
}

/** The katex plugin lets an unclosed "$$" swallow the rest of the document, which happens on every "$$" typed. */
function guardMathBlock(engine: Engine): void {
  const { ruler } = engine.block
  const mathBlock = ruler.__rules__[ruler.__find__('math_block')]!.fn
  ruler.at(
    'math_block',
    (state, startLine, endLine, silent) => {
      const open = state.bMarks[startLine]! + state.tShift[startLine]!
      if (!state.src.startsWith('$$', open)) return false
      const close = state.src.indexOf('$$', open + 2)
      if (close < 0 || close >= state.eMarks[endLine - 1]!) return false
      return mathBlock(state, startLine, endLine, silent)
    },
    { alt: ['paragraph', 'reference', 'blockquote', 'list'] }
  )
}

/** Pandoc's rule: no space just inside the dollars. Keeps "$ 5 and $ 6" and "$5 or $ 6" as text. */
function dollarTextRule(state: StateInline, silent: boolean): boolean {
  const { src, pos } = state
  if (src[pos] !== '$' || src[pos + 1] === '$' || src[pos - 1] === '$') return false
  let close = src.indexOf('$', pos + 1)
  while (close > 0 && src[close - 1] === '\\') close = src.indexOf('$', close + 1)
  if (close < 0 || (!/\s/.test(src[pos + 1]!) && !/\s/.test(src[close - 1]!))) return false
  if (!silent) state.pending += '$'
  state.pos++
  return true
}

/** "- [ ] text" and "> [!NOTE]": taken out of the text before it is parsed as inline Markdown. */
export function markTasksAndAlerts(tokens: Token[], env: DocEnv): void {
  for (let i = 0; i + 2 < tokens.length; i++) {
    const open = tokens[i]!
    const inline = tokens[i + 2]!
    if (tokens[i + 1]!.type !== 'paragraph_open' || inline.type !== 'inline') continue
    if (open.type === 'list_item_open') markTask(open, inline, env)
    else if (open.type === 'blockquote_open') markAlert(tokens, i)
  }
}

function markTask(item: Token, inline: Token, env: DocEnv): void {
  const match = /^\[([ xX])\]\s+/.exec(inline.content)
  if (!match || !isTaskLine(env.sourceLines(inline.map![0]))) return
  inline.content = inline.content.slice(match[0].length)
  inline.meta = { ...inline.meta, task: { checked: match[1] !== ' ', line: inline.map![0] } }
  item.attrJoin('class', own('md-task-item'))
}

function markAlert(tokens: Token[], index: number): void {
  const inline = tokens[index + 2]!
  const match = ALERT_MARKER.exec(inline.content)
  if (!match) return
  const kind = match[1]!.toLowerCase() as AlertKind
  const open = tokens[index]!
  open.meta = { ...open.meta, alert: t(`alert.${kind}`) }
  open.tag = 'div'
  open.attrJoin('class', `${own('md-alert')} ${own(`md-alert-${kind}`)}`)
  const close = tokens.findIndex((token, i) => i > index && token.type === 'blockquote_close' && token.level === open.level)
  if (close > 0) tokens[close]!.tag = 'div'

  inline.content = inline.content.slice(match[0].length)
  if (inline.content === '') {
    tokens.splice(index + 1, 3)
    return
  }
  for (const token of [tokens[index + 1]!, inline]) token.map = [token.map![0] + 1, token.map![1]]
}

/** Runs the inline phase (inline syntax, autolinks, emoji) on the given tokens. */
export function parseInline(tokens: Token[], src: string, env: DocEnv): void {
  const state: StateCore = new md.core.State(src, md, env)
  state.tokens = tokens
  md.core.process(state)
  for (const token of tokens) {
    const task = token.meta?.['task']
    if (!task || !token.children) continue
    const box = new state.Token('task_checkbox', '', 0)
    box.meta = task as Record<string, unknown>
    token.children.unshift(box)
  }
}

/** Marks every element that has a source position. Lines are relative to env.base. */
export function markLines(tokens: Token[], env: DocEnv): void {
  for (const token of tokens) {
    if (!token.map || !token.block || token.nesting < 0 || token.hidden || token.type === 'inline') continue
    const start = token.map[0] - env.base
    const end = token.map[1] - env.base
    const kind = token.type === 'heading_open' && token.meta?.['heading'] ? 'heading' : 'line'
    token.meta = { ...token.meta, marker: markerHtml({ kind, start, end }) }
  }
}

function markerOf(token: Token): string {
  return (token.meta?.['marker'] as string | undefined) ?? ''
}

function widgetHtml(env: DocEnv, widget: Widget, tag: 'div' | 'span', map: [number, number] | null): string {
  const [start, end] = map ? [map[0] - env.base, map[1] - env.base] : [-1, -1]
  const index = env.widgets.push(widget) - 1
  return `<${tag}${markerHtml({ kind: 'widget', start, end, index })}></${tag}>`
}

function createRendererRules(engine: Engine): Record<string, RendererRule> {
  const withMarker: RendererRule = (tokens, idx, options, _env, renderer) => {
    const html = renderer.renderToken(tokens, idx, options)
    const marker = markerOf(tokens[idx]!)
    return marker ? html.replace(/^(\s*<[a-z0-9]+)/, (tag) => tag + marker) : html
  }

  const codeBlock: RendererRule = (tokens, idx, _options, env) => {
    const token = tokens[idx]!
    const lang = engine.utils.unescapeAll(token.info).trim().split(/[\s,{]/)[0]!
    const widget = codeWidget(token.content, lang)
    return widgetHtml(env as DocEnv, widget, 'div', token.map) + '\n'
  }

  const math =
    (display: boolean): RendererRule =>
    (tokens, idx, _options, env) => {
      const token = tokens[idx]!
      let tex = token.content
      if (!display && tex.length > 2 && tex.startsWith('`') && tex.endsWith('`')) tex = tex.slice(1, -1)
      const isDisplay = display || /\\begin\{(?:align|equation|gather|cd|alignat)\*?\}/i.test(tex)
      // Math in the middle of a paragraph must stay a <span>: a <div> would close the <p>.
      const isBlock = token.block && token.map !== null
      return widgetHtml(env as DocEnv, { kind: 'math', tex: tex.trim(), display: isDisplay }, isBlock ? 'div' : 'span', token.map)
    }

  return {
    paragraph_open: withMarker,
    heading_open: withMarker,
    bullet_list_open: withMarker,
    ordered_list_open: withMarker,
    list_item_open: withMarker,
    blockquote_open: (tokens, idx, options, env, renderer) => {
      const title = tokens[idx]!.meta?.['alert'] as string | undefined
      const html = withMarker(tokens, idx, options, env, renderer)
      return title ? `${html}<p class="${own('md-alert-title')}">${title}</p>\n` : html
    },
    table_open: (tokens, idx, options, env, renderer) =>
      `<div class="${own('md-table')}">${withMarker(tokens, idx, options, env, renderer)}`,
    table_close: () => '</table></div>\n',
    tr_open: withMarker,
    hr: withMarker,
    // A line break between two Chinese characters is not a space.
    softbreak: (tokens, idx) => {
      const isCjkAround = CJK_END.test(tokens[idx - 1]?.content ?? '') && CJK_START.test(tokens[idx + 1]?.content ?? '')
      return isCjkAround ? '' : '\n'
    },
    fence: codeBlock,
    code_block: codeBlock,
    math_inline: math(false),
    math_inline_block: math(true),
    math_block: math(true),
    task_checkbox: (tokens, idx, _options, env) => {
      const { checked, line } = tokens[idx]!.meta as { checked: boolean; line: number }
      return widgetHtml(env as DocEnv, { kind: 'task', checked }, 'span', [line, line + 1])
    },
    front_matter: (tokens, idx) => frontMatterHtml(tokens[idx]!),
    footnote_ref: (tokens, idx) => {
      const { id, subId = 0 } = tokens[idx]!.meta as { id: number; subId?: number }
      const number = id + 1
      return `<sup class="${own('md-footnote-ref')}"><a href="#fn:${number}" id="${own(`fnref:${number}:${subId}`)}">${number}</a></sup>`
    },
    footnote_anchor: (tokens, idx) => {
      const { id, subId = 0 } = tokens[idx]!.meta as { id: number; subId?: number }
      return ` <a href="#fnref:${id + 1}:${subId}" class="${own('md-footnote-back')}" aria-label="${escapeHtml(t('preview.backToText'))}">\u21a9\ufe0e</a>`
    }
  }
}

function codeWidget(code: string, lang: string): Widget {
  const name = lang.toLowerCase()
  if (name === 'mermaid') return { kind: 'mermaid', code }
  if (name === 'math') return { kind: 'math', tex: code.trim(), display: true }
  return { kind: 'code', code, lang }
}

function frontMatterHtml(token: Token): string {
  const rows = parseFrontMatter(token.content).map(
    ({ key, value }) => `<div><dt>${escapeHtml(key)}</dt><dd>${escapeHtml(value)}</dd></div>`
  )
  return `<dl class="${own('md-front-matter')}"${markerOf(token)}>${rows.join('')}</dl>\n`
}
