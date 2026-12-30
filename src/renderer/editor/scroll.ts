import type { EditorView } from '@codemirror/view'

const MAX_CORRECTIONS = 4
const USER_INPUT = ['wheel', 'touchmove', 'pointerdown', 'keydown', 'drop', 'paste'] as const

/**
 * Scroll position as a fractional line: 12.5 is halfway down the 13th line, however tall or wrapped it is.
 *
 * Tells the user's scrolling from our own by its cause, not by timing: after a programmatic scroll all scroll
 * events are ignored until there is input in the editor. Inertia keeps sending wheel events, so it counts as
 * input for as long as it lasts, and late corrections by CodeMirror's height measuring do not.
 */
export class EditorScroll {
  private byUser = false
  /** Where the last programmatic scroll ended; its event may arrive after new input. */
  private expectedTop = -Infinity
  /** Last known position, for while the pane is hidden and cannot be measured. */
  private line = 0
  private wasHidden = false
  private frame = 0

  constructor(
    private readonly view: EditorView,
    private readonly onScroll: (topLine: number) => void
  ) {
    for (const type of USER_INPUT) view.dom.addEventListener(type, this.noteUserInput, { capture: true, passive: true })
    view.scrollDOM.addEventListener('scroll', this.handleScroll, { passive: true })
  }

  destroy(): void {
    cancelAnimationFrame(this.frame)
    for (const type of USER_INPUT) this.view.dom.removeEventListener(type, this.noteUserInput, { capture: true })
    this.view.scrollDOM.removeEventListener('scroll', this.handleScroll)
  }

  /** Scrolling caused by whatever happens next is the user's doing (e.g. undo from the menu). */
  noteUserInput = (): void => {
    this.byUser = true
  }

  /** Scrolling caused by whatever happens next is not. */
  noteProgrammatic(): void {
    this.byUser = false
    cancelAnimationFrame(this.frame)
  }

  private get isVisible(): boolean {
    return this.view.scrollDOM.clientHeight > 0
  }

  private handleScroll = (): void => {
    if (!this.isVisible) {
      this.wasHidden = true
      return
    }
    if (this.wasHidden) return
    const { scrollTop } = this.view.scrollDOM
    this.line = this.lineAt(scrollTop)
    const isOwn = Math.abs(scrollTop - this.expectedTop) < 1.5
    this.expectedTop = -Infinity
    if (this.byUser && !isOwn) this.onScroll(this.line)
  }

  /** The first line includes the padding above it, so that 0 is the very top. */
  private extent(lineNumber: number): { top: number; height: number } {
    const block = this.view.lineBlockAt(this.view.state.doc.line(lineNumber).from)
    const padding = this.view.documentPadding.top
    const top = lineNumber === 1 ? 0 : block.top + padding
    return { top, height: block.bottom + padding - top }
  }

  private lineAt(scrollTop: number): number {
    const height = Math.max(0, scrollTop - this.view.documentPadding.top)
    const { number } = this.view.state.doc.lineAt(this.view.lineBlockAtHeight(height).from)
    const { top, height: lineHeight } = this.extent(number)
    return number - 1 + Math.min(1, Math.max(0, (scrollTop - top) / (lineHeight || 1)))
  }

  private topOf(line: number): number {
    const number = Math.min(this.view.state.doc.lines, Math.max(1, Math.floor(line) + 1))
    const { top, height } = this.extent(number)
    return top + height * Math.min(1, Math.max(0, line - (number - 1)))
  }

  getTopLine(): number {
    if (this.isVisible && !this.wasHidden) this.line = this.lineAt(this.view.scrollDOM.scrollTop)
    return this.line
  }

  scrollToLine(line: number): void {
    this.noteProgrammatic()
    this.line = line
    if (!this.isVisible) {
      this.wasHidden = true
      return
    }
    this.apply(line, 0)
  }

  /** Heights of lines that were never rendered are estimates, so check again once they have been measured. */
  private apply(line: number, corrections: number): void {
    const { scrollDOM } = this.view
    const top = this.topOf(line)
    const before = scrollDOM.scrollTop
    if (Math.abs(before - top) >= 0.5) scrollDOM.scrollTop = top
    // Read back: the browser clamps and rounds.
    if (scrollDOM.scrollTop !== before) this.expectedTop = scrollDOM.scrollTop
    else if (corrections > 0) return
    if (corrections >= MAX_CORRECTIONS) return
    this.frame = requestAnimationFrame(() => {
      if (!this.byUser && this.isVisible) this.apply(line, corrections + 1)
    })
  }

  /** After the pane was shown again: browsers may or may not have kept the scroll position. */
  restoreIfHidden(): void {
    if (!this.isVisible) {
      this.wasHidden = true
      return
    }
    if (!this.wasHidden) return
    this.wasHidden = false
    this.scrollToLine(this.line)
  }
}
