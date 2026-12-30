import katex from 'katex'
import { t } from '@shared/i18n'
import { highlightCode, languageLabel } from './highlight'
import { LruCache } from './lruCache'
import { sanitizeWidget } from './sanitize'
import type { Widget } from './types.internal'

export type RenderMode = 'app' | 'export'

const mathCache = new LruCache<string, string>(2000)
/** Raw HTML of all widgets of a batch is parsed in one go: one DOMPurify call each would dominate rendering. */
const SEPARATED = 'div'

/** Builds the elements for the widgets, in order. */
export function createWidgets(widgets: Widget[], mode: RenderMode): HTMLElement[] {
  const contents = sanitizeWidget(widgets.map((widget) => `<${SEPARATED}>${contentHtml(widget, mode)}</${SEPARATED}>`).join(''))
  const holders = [...contents.children]
  return widgets.map((widget, i) => createWidget(widget, holders[i]!, mode))
}

function contentHtml(widget: Widget, mode: RenderMode): string {
  if (widget.kind === 'math') return mathHtml(widget.tex, widget.display, mode)
  if (widget.kind === 'code') return `<code>${highlightCode(widget.code.replace(/\n$/, ''), widget.lang)}</code>`
  return ''
}

/**
 * No MathML in the app: as soon as a page contains any, Chromium loads style rules that make every
 * inserted element restyle all its siblings, which takes 170 ms in a long document. createWidget()
 * adds the label that MathML would give to screen readers.
 */
function mathHtml(tex: string, displayMode: boolean, mode: RenderMode): string {
  try {
    return mathCache.getOrCreate(`${mode} ${displayMode} ${tex}`, () => {
      const output = mode === 'app' ? 'html' : 'htmlAndMathml'
      return katex.renderToString(tex, { output, displayMode, throwOnError: false, strict: 'ignore', maxSize: 50, errorColor: 'var(--danger)' })
    })
  } catch {
    // Only for errors outside TeX itself, such as a stack overflow in deeply nested input.
    // Not cached, because the text depends on the language.
    return `<span class="katex-error">${t('preview.mathTooComplex')}</span>`
  }
}

function createWidget(widget: Widget, content: Element, mode: RenderMode): HTMLElement {
  switch (widget.kind) {
    case 'math': {
      // A <span> even for display math, which may be in the middle of a paragraph.
      const element = create('span', widget.display ? 'md-math' : 'md-math-inline')
      element.append(...content.childNodes)
      if (mode === 'app') {
        element.setAttribute('role', 'math')
        element.setAttribute('aria-label', widget.tex)
      }
      return element
    }
    case 'code':
      return createCode(widget.lang, content.firstElementChild!, mode)
    case 'mermaid': {
      const element = create('div', 'md-diagram')
      diagramSources.set(element, widget.code)
      return element
    }
    case 'task': {
      const box = create('input', 'md-task')
      box.type = 'checkbox'
      box.toggleAttribute('checked', widget.checked)
      if (mode === 'export') box.disabled = true
      return box
    }
  }
}

/** Mermaid source of each diagram element; mermaid.ts fills them in. */
export const diagramSources = new WeakMap<Element, string>()

function createCode(lang: string, code: Element, mode: RenderMode): HTMLElement {
  const box = create('div', 'md-code')
  const label = languageLabel(lang)
  if (label) {
    const name = create('span', 'md-code-lang')
    name.textContent = label
    box.append(name)
  }
  if (mode === 'app') {
    const button = create('button', 'md-copy')
    button.type = 'button'
    button.textContent = t('preview.copy')
    box.append(button)
  }
  const pre = document.createElement('pre')
  pre.append(code)
  box.append(pre)
  return box
}

function create<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  element.className = className
  return element
}
