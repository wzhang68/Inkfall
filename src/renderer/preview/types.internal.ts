import type { OutlineItem } from './types'
import type { BlockCount } from './words'

/** Parts whose DOM is built by us from their text instead of coming out of the Markdown HTML. */
export type Widget =
  | { kind: 'math'; tex: string; display: boolean }
  | { kind: 'code'; code: string; lang: string }
  | { kind: 'mermaid'; code: string }
  | { kind: 'task'; checked: boolean }

export interface BlockHeading {
  level: number
  text: string
  /** relative to the block */
  line: number
}

/** A top-level piece of the document. Independent of its position, so it can be reused when lines shift. */
export interface Block {
  /** Two blocks with the same key render identically. */
  key: string
  html: string
  widgets: Widget[]
  headings: BlockHeading[]
  lineCount: number
  /** Contains raw HTML that could affect what follows: must be parsed and sanitised on its own. */
  rawHtml: boolean
  words: BlockCount
}

export interface PlacedBlock {
  block: Block
  /** 0-based source line */
  start: number
  /** one per heading */
  slugs: string[]
}

export interface ParsedDocument {
  blocks: PlacedBlock[]
  outline: OutlineItem[]
  lineCount: number
  words: BlockCount
}
