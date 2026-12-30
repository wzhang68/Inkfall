import 'katex/dist/katex.min.css'
import { language, t, type Language } from '@shared/i18n'
import './preview.css'
import { BlockView } from './blockView'
import { drawDiagrams } from './diagrams'
import { forgetParses, parseDocument } from './document'
import { retryImages, showPlaceholder } from './images'
import { detectLanguage } from './language'
import { LINE_ATTR, LINE_END_ATTR } from './materialize'
import { ScrollMap } from './scrollMap'
import { userId } from './sanitize'
import { slugify } from './slug'
import type { CreatePreview, PreviewCallbacks, PreviewHandle, PreviewSettings } from './types'
import { openZoom } from './zoom'

export const createPreview: CreatePreview = (parent, settings, callbacks) => new Preview(parent, settings, callbacks)

/** Room above a heading that was jumped to. */
const HEADING_MARGIN = 16
const COPIED_MS = 1500
/** How long after a wheel, key or pointer event scrolling still counts as the user's. */
const USER_INPUT_MS = 400

class Preview implements PreviewHandle {
  private readonly scroller = document.createElement('div')
  private readonly content = document.createElement('article')
  private readonly view = new BlockView(this.content)
  private readonly map = new ScrollMap(this.scroller, this.content, this.view)
  private readonly brokenUrls = new Set<string>()
  private readonly resizeObserver = new ResizeObserver(() => this.onResize())
  private readonly listeners = new AbortController()

  private shownLanguage: Language | null = null
  private source: string | null = null
  private docPath: string | null = null
  private dark = document.documentElement.dataset['theme'] === 'dark'
  /** Raised by everything that makes running diagram work obsolete. */
  private generation = 0
  private closeZoom: (() => void) | null = null

  /** scrollTop we set ourselves, until its scroll event has arrived */
  private expectedTop: number | null = null
  /** Line last scrolled to, kept in place while images and diagrams above it load. */
  private pinnedLine: number | null = null
  private lastHeight = 0
  private lastUserInput = -Infinity

  constructor(
    parent: HTMLElement,
    settings: PreviewSettings,
    private readonly callbacks: PreviewCallbacks
  ) {
    this.scroller.className = 'md-preview'
    this.scroller.tabIndex = 0
    this.scroller.setAttribute('role', 'document')
    this.content.className = 'md-body'
    this.scroller.append(this.content)
    this.updateSettings(settings)
    this.addListeners()
    parent.append(this.scroller)
    this.resizeObserver.observe(this.content)
    this.resizeObserver.observe(this.scroller)
  }

  async render(source: string, docPath: string | null): Promise<void> {
    if (docPath !== this.docPath || this.source === null) {
      this.view.clear()
      this.brokenUrls.clear()
      this.setScrollTop(0)
      this.pinnedLine = null
    } else if (source !== this.source) {
      this.pinnedLine = null
    }
    this.source = source
    this.docPath = docPath

    const parsed = parseDocument(source)
    const language = detectLanguage(source)
    // Setting it, even to the same value, restyles the whole page.
    if (this.content.lang !== language) this.content.lang = language
    this.view.update(parsed, { docPath, mode: 'app', brokenUrls: this.brokenUrls })
    this.map.setLineCount(parsed.lineCount)
    retryImages(this.content, (url) => this.brokenUrls.delete(url))
    await this.drawDiagrams()
  }

  scrollToLine(line: number): void {
    this.setScrollTop(this.map.lineToTop(line))
    this.pinnedLine = line
  }

  scrollToSlug(slug: string): void {
    const target = this.findAnchor(slug)
    if (target) this.scrollToElement(target)
  }

  getTopLine(): number {
    const { scrollTop, scrollHeight, clientHeight } = this.scroller
    // The last screenful cannot be scrolled to the top; at the very end, report the end.
    if (scrollTop > 0 && scrollTop + clientHeight >= scrollHeight - 1) return this.map.topToLine(scrollHeight)
    return this.map.topToLine(scrollTop)
  }

  updateSettings({ previewFontSize, contentWidth }: PreviewSettings): void {
    this.scroller.style.setProperty('--md-font-size', `${previewFontSize}px`)
    this.scroller.style.setProperty('--md-width', contentWidth > 0 ? `${contentWidth}px` : 'none')
    if (this.shownLanguage !== language()) this.translate()
  }

  /** Builds everything again; the texts are part of the blocks. */
  private translate(): void {
    const isFirst = this.shownLanguage === null
    this.shownLanguage = language()
    this.scroller.setAttribute('aria-label', t('pane.preview'))
    // Also when nothing has been shown yet: the outline and the word count fill the same cache.
    forgetParses()
    if (isFirst || this.source === null) return
    const line = this.getTopLine()
    this.view.clear()
    void this.render(this.source, this.docPath)
    this.scrollToLine(line)
  }

  setDark(dark: boolean): void {
    if (dark === this.dark) return
    this.dark = dark
    void this.drawDiagrams()
  }

  destroy(): void {
    this.generation++
    this.listeners.abort()
    this.resizeObserver.disconnect()
    this.closeZoom?.()
    this.scroller.remove()
  }

  private async drawDiagrams(): Promise<void> {
    const generation = ++this.generation
    await drawDiagrams(this.content, this.dark, () => generation === this.generation)
  }

  // ---- Scrolling ----

  private setScrollTop(top: number): void {
    const before = this.scroller.scrollTop
    this.scroller.scrollTop = top
    if (this.scroller.scrollTop !== before) this.expectedTop = this.scroller.scrollTop
  }

  private onScroll(): void {
    const { scrollTop, scrollHeight } = this.scroller
    const isOurs = this.expectedTop !== null && Math.abs(scrollTop - this.expectedTop) < 1
    this.expectedTop = null
    // The browser moves the page as well when something above the visible part changes its height.
    const isLayout = scrollHeight !== this.lastHeight && performance.now() - this.lastUserInput > USER_INPUT_MS
    this.lastHeight = scrollHeight
    if (isOurs || isLayout) return
    this.pinnedLine = null
    this.callbacks.onScroll(this.getTopLine())
  }

  private onResize(): void {
    const { scrollHeight, scrollTop } = this.scroller
    if (scrollHeight !== this.lastHeight) this.expectedTop = scrollTop
    this.lastHeight = scrollHeight
    if (this.pinnedLine !== null) this.setScrollTop(this.map.lineToTop(this.pinnedLine))
  }

  private scrollToElement(element: Element): void {
    for (let details = element.closest('details'); details; details = details.parentElement?.closest('details') ?? null) {
      details.open = true
    }
    this.map.invalidate()
    this.pinnedLine = null
    const top = element.getBoundingClientRect().top - this.content.getBoundingClientRect().top
    this.setScrollTop(top - HEADING_MARGIN)
  }

  private findAnchor(hash: string): Element | null {
    const decoded = safeDecode(hash)
    const candidates = [hash, decoded, slugify(decoded), userId(decoded)]
    const elements = [...this.content.querySelectorAll('[id], a[name]')]
    for (const candidate of candidates) {
      const found = elements.find((element) => element.id === candidate || element.getAttribute('name') === candidate)
      if (found) return found
    }
    return null
  }

  // ---- Events ----

  private addListeners(): void {
    const { signal } = this.listeners
    const { scroller, content } = this
    scroller.addEventListener('scroll', () => this.onScroll(), { signal, passive: true })
    for (const type of ['wheel', 'keydown', 'pointerdown', 'pointermove', 'touchmove']) {
      const onInput = (event: Event) => {
        if (event.type !== 'pointermove' || (event as PointerEvent).buttons > 0) this.lastUserInput = performance.now()
      }
      scroller.addEventListener(type, onInput, { signal, passive: true })
    }
    content.addEventListener('click', (event) => this.onClick(event), { signal })
    // Middle click, which would open a window.
    content.addEventListener('auxclick', (event) => event.button === 1 && this.onLinkClick(event), { signal })
    content.addEventListener('dblclick', (event) => this.onDoubleClick(event), { signal })
    content.addEventListener('toggle', () => this.map.invalidate(), { signal, capture: true })
    content.addEventListener(
      'error',
      ({ target }) => {
        if (!(target instanceof HTMLImageElement)) return
        this.brokenUrls.add(target.getAttribute('src') ?? '')
        showPlaceholder(target)
      },
      { signal, capture: true }
    )
  }

  private onClick(event: MouseEvent): void {
    if (this.onLinkClick(event)) return
    const target = event.target as Element
    if (target instanceof HTMLInputElement && target.matches('.md-task')) {
      // The checkbox changes when the new source is rendered.
      event.preventDefault()
      this.callbacks.onToggleTask(Number(target.getAttribute(LINE_ATTR)), target.checked)
    } else if (target instanceof HTMLButtonElement && target.matches('.md-copy')) {
      void copyCode(target)
    } else if (target instanceof HTMLImageElement) {
      this.closeZoom?.()
      this.closeZoom = openZoom(target)
    }
  }

  private onLinkClick(event: MouseEvent): boolean {
    const link = (event.target as Element).closest('a, area')
    if (!link) return false
    event.preventDefault()
    const href = link.getAttribute('href') ?? link.getAttribute('xlink:href')
    if (!href) return true
    if (!href.startsWith('#')) {
      this.callbacks.onOpenLink(href)
      return true
    }
    const target = this.findAnchor(href.slice(1))
    if (target) this.scrollToElement(target)
    else if (href === '#' || href === '#top') this.setScrollTop(0)
    // Following a link is the user's doing, unlike other jumps.
    if (this.expectedTop !== null) this.callbacks.onScroll(this.getTopLine())
    return true
  }

  private onDoubleClick(event: MouseEvent): void {
    const target = event.target as Element
    if (target.closest('a, input, button, summary, img, video, audio')) return
    const element = target.closest(`[${LINE_ATTR}]`)
    if (!element) {
      const top = event.clientY - this.content.getBoundingClientRect().top
      this.callbacks.onEditAt(Math.floor(this.map.topToLine(top)))
      return
    }
    if (this.callbacks.onEditDiagram && target.closest('.md-diagram')) {
      this.callbacks.onEditDiagram(Number(element.getAttribute(LINE_ATTR)))
      return
    }
    let start = Number(element.getAttribute(LINE_ATTR))
    let end = Number(element.getAttribute(LINE_END_ATTR))
    let box = element
    if (element.matches('.md-code')) {
      const code = element.querySelector('code')!
      const lines = code.textContent.split('\n').length
      // Fences have a line of their own above the code; indented code does not.
      if (end - start > lines) start++
      end = start + lines
      box = code
    }
    const { top, height } = box.getBoundingClientRect()
    const ratio = height > 0 ? Math.min(0.999, Math.max(0, (event.clientY - top) / height)) : 0
    this.callbacks.onEditAt(Math.floor(start + ratio * Math.max(1, end - start)))
  }
}

async function copyCode(button: HTMLButtonElement): Promise<void> {
  const code = button.closest('.md-code')?.querySelector('code')?.textContent ?? ''
  let copied = true
  try {
    await navigator.clipboard.writeText(code)
  } catch {
    copied = false
  }
  button.textContent = t(copied ? 'preview.copied' : 'preview.copyFailed')
  button.classList.add('is-active')
  setTimeout(() => {
    button.textContent = t('preview.copy')
    button.classList.remove('is-active')
  }, COPIED_MS)
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
