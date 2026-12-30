export interface OutlineItem {
  level: number
  text: string
  /** 0-based source line */
  line: number
  /** id of the rendered heading */
  slug: string
}

export interface PreviewSettings {
  previewFontSize: number
  contentWidth: number
}

export interface PreviewCallbacks {
  /** Any link that is not an in-page #hash (those are handled internally). Raw href from the source. */
  onOpenLink(href: string): void
  /** Checkbox clicked. The preview does not change itself; the caller edits the source and re-renders. */
  onToggleTask(line: number, checked: boolean): void
  /** Fires on user scroll only, not after scrollToLine(). Fractional 0-based source line at the top. */
  onScroll(topLine: number): void
  /** Double click on a Mermaid diagram; without it such a click counts as onEditAt */
  onEditDiagram?(line: number): void
  /** Double click on a block: jump to source */
  onEditAt(line: number): void
}

export interface PreviewHandle {
  /** Latest call wins; stale async work (mermaid) is dropped. Keeps scroll position when docPath is unchanged. */
  render(source: string, docPath: string | null): Promise<void>
  scrollToLine(line: number): void
  scrollToSlug(slug: string): void
  getTopLine(): number
  updateSettings(s: PreviewSettings): void
  setDark(dark: boolean): void
  destroy(): void
}

export type CreatePreview = (parent: HTMLElement, settings: PreviewSettings, callbacks: PreviewCallbacks) => PreviewHandle

/** Complete standalone HTML document: inlined CSS (+ KaTeX fonts), local images as data URIs, mermaid as SVG. Always light theme. */
export type ExportDocument = (source: string, opts: { title: string; docPath: string | null }) => Promise<string>
export type ExtractOutline = (source: string) => OutlineItem[]
/** Returns source with the task marker on that line set, or unchanged source if the line has none. */
export type ToggleTask = (source: string, line: number, checked: boolean) => string
export interface TextStats {
  /** Chinese characters + words and numbers in other scripts, without punctuation */
  words: number
  /** the same plus Chinese punctuation, close to what Word shows */
  withPunctuation: number
  cjk: number
  latin: number
  /** without whitespace */
  chars: number
  minutes: number
}
export interface DocStats extends TextStats {
  paragraphs: number
}
/** Counts what a reader sees: no Markdown syntax, front matter, formulas or diagrams. */
export type CountWords = (source: string) => DocStats
/** Counts plain text such as a selection. Does not touch the cached parse of the document. */
export type CountSelection = (text: string) => TextStats
/** HTML for the clipboard: inline styles only, images and diagrams embedded, formulas as TeX. */
export type RichText = (source: string, docPath: string | null) => Promise<string>
