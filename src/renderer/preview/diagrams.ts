import type { Mermaid } from 'mermaid'
import { t } from '@shared/i18n'
import { LruCache } from './lruCache'
import { sanitizeWidget } from './sanitize'
import { diagramSources } from './widgets'

type Drawing = { svg: string } | { error: string; line?: number }

const drawings = new LruCache<string, Drawing>(200)
/** Widths are computed from built-in tables for Arimo, which has the metrics of Helvetica and Arial. */
const FONT = 'Arimo, Helvetica, Arial, "PingFang SC", sans-serif'

const MIN_SCALE = 0.6

/** Quiet colours close to tokens.css; Mermaid calculates with them, so they cannot be CSS variables. */
const LIGHT = {
  background: '#ffffff',
  primaryColor: '#eaf2fa',
  primaryBorderColor: '#7ba6d0',
  primaryTextColor: '#1f2328',
  secondaryColor: '#f0ebf8',
  tertiaryColor: '#f5f6f7',
  tertiaryBorderColor: '#dfe2e6',
  tertiaryTextColor: '#1f2328',
  lineColor: '#59636e',
  textColor: '#1f2328',
  noteBkgColor: '#fbf3dc',
  noteBorderColor: '#dcc78c',
  noteTextColor: '#1f2328',
  ...pieColors(['#7ba6d0', '#8fc3a0', '#e3c078', '#c79bd4', '#e0a08f', '#8ec5cc', '#b5bd7f', '#a9b1bb'], '#ffffff')
}
const DARK = {
  darkMode: 'true',
  background: '#1c1e21',
  primaryColor: '#26333f',
  primaryBorderColor: '#5b87ae',
  primaryTextColor: '#dfe2e6',
  secondaryColor: '#332d3e',
  tertiaryColor: '#232629',
  tertiaryBorderColor: '#363a3f',
  tertiaryTextColor: '#dfe2e6',
  lineColor: '#a2a9b2',
  textColor: '#dfe2e6',
  noteBkgColor: '#3a3425',
  noteBorderColor: '#6e6240',
  noteTextColor: '#dfe2e6',
  ...pieColors(['#4a7196', '#4c7d5e', '#8a7038', '#7a5688', '#8f5a4c', '#487a81', '#6d7440', '#5d656e'], '#1c1e21')
}

function pieColors(colors: string[], stroke: string): Record<string, string> {
  const slices = colors.map((color, i) => [`pie${i + 1}`, color])
  return { ...Object.fromEntries(slices), pieStrokeColor: stroke, pieOuterStrokeColor: stroke, pieOpacity: '1' }
}

/** What an element shows at the moment, as a cache key. */
const shown = new WeakMap<Element, string>()

let mermaidModule: Promise<Mermaid> | null = null
let nextId = 0

async function loadMermaid(): Promise<Mermaid> {
  mermaidModule ??= import('mermaid').then((module) => module.default)
  try {
    return await mermaidModule
  } catch (error) {
    mermaidModule = null
    throw error
  }
}

/**
 * Draws the diagrams below root that do not show their source yet. Until a new drawing is ready the
 * element keeps the previous one. Stops as soon as isCurrent() returns false.
 */
export async function drawDiagrams(root: ParentNode, dark: boolean, isCurrent: () => boolean = () => true): Promise<void> {
  const pending: { element: Element; key: string; source: string }[] = []
  for (const element of root.querySelectorAll('.md-diagram')) {
    const source = diagramSources.get(element)
    if (source === undefined) continue
    const key = `${dark ? 'dark' : 'light'}\n${source}`
    if (shown.get(element) === key && element.hasChildNodes()) continue
    const drawing = drawings.get(key)
    if (drawing) show(element, key, source, drawing)
    else {
      if (!element.hasChildNodes()) element.append(createText('md-diagram-pending', t('preview.drawing')))
      pending.push({ element, key, source })
    }
  }
  if (pending.length === 0) return

  let mermaid: Mermaid
  try {
    mermaid = await loadMermaid()
  } catch {
    if (isCurrent()) for (const { element, source } of pending) show(element, '', source, { error: t('preview.noMermaid') })
    return
  }
  for (const { element, key, source } of pending) {
    if (!isCurrent()) return
    let drawing = drawings.get(key)
    if (!drawing) {
      drawing = await draw(mermaid, source, dark)
      drawings.set(key, drawing)
      // Lets input through between two diagrams.
      await new Promise((resolve) => setTimeout(resolve))
      if (!isCurrent()) return
    }
    show(element, key, source, drawing)
  }
}

async function draw(mermaid: Mermaid, source: string, dark: boolean): Promise<Drawing> {
  try {
    const { svg } = await mermaid.render(`mdd${nextId++}`, source, {
      config: { securityLevel: 'strict', theme: 'base', themeVariables: dark ? DARK : LIGHT, fontFamily: FONT }
    })
    return { svg }
  } catch (error) {
    const { shortMessage, message, line } = error as { shortMessage?: string; message?: string; line?: number }
    const text = shortMessage ?? message?.split('\n')[0] ?? String(error)
    return { error: text, line }
  }
}

function show(element: Element, key: string, source: string, drawing: Drawing): void {
  shown.set(element, key)
  if ('svg' in drawing) {
    element.replaceChildren(sanitizeWidget(drawing.svg))
    const svg = element.querySelector('svg')
    const width = Number(svg?.getAttribute('viewBox')?.split(' ')[2])
    // In a narrow pane a wide diagram scrolls rather than shrinking until its text is unreadable.
    if (svg && width) svg.style.minWidth = `${Math.round(width * MIN_SCALE)}px`
    return
  }
  const error = createText('md-diagram-error', t('preview.diagramError', {
    error: drawing.line ? t('mm.line', { line: String(drawing.line), what: drawing.error }) : drawing.error
  }))
  const lastGood = element.querySelector(':scope > svg')
  if (lastGood) element.replaceChildren(lastGood, error)
  else {
    const pre = document.createElement('pre')
    pre.append(createText('md-diagram-source', source.trimEnd()))
    element.replaceChildren(error, pre)
  }
}

function createText(className: string, text: string): HTMLElement {
  const element = document.createElement(className === 'md-diagram-source' ? 'code' : 'div')
  element.className = className
  element.textContent = text
  return element
}
