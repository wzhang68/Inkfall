import type { EditorSettings } from './types'

const SAMPLE = '0'.repeat(50)
/** Used until the editor is laid out for the first time; close to SF Mono. */
const FALLBACK_RATIO = 0.62

let tableFontRatio = 0

/**
 * Publishes the width of a monospace character as --md-cell-ratio (in em). Hanging indents are multiples of it.
 */
export function measureFonts(dom: HTMLElement): void {
  const probe = document.createElement('span')
  probe.textContent = SAMPLE
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font:100px var(--font-mono)'
  dom.append(probe)
  const ratio = probe.getBoundingClientRect().width / SAMPLE.length / 100 || FALLBACK_RATIO
  probe.remove()
  dom.style.setProperty('--md-cell-ratio', ratio.toFixed(4))
  loadTableFont(ratio)
}

/**
 * Chinese characters are normally narrower than two monospace characters, which would leave the pipes of an
 * aligned table ragged. This variant of the system font is scaled to be exactly two wide.
 */
function loadTableFont(ratio: number): void {
  if (Math.abs(ratio - tableFontRatio) < 0.001) return
  tableFontRatio = ratio
  const style = document.getElementById('md-table-font') ?? document.head.appendChild(document.createElement('style'))
  style.id = 'md-table-font'
  style.textContent = tableFace(ratio, 400, 'PingFangSC-Regular', 'Microsoft YaHei') + tableFace(ratio, 600, 'PingFangSC-Semibold', 'Microsoft YaHei Bold')
}

const tableFace = (ratio: number, weight: number, name: string, windowsName: string): string => `@font-face {
  font-family: "MD Table CJK";
  font-weight: ${weight};
  src: local("${name}"), local("PingFang SC"), local("STHeitiSC-Medium"), local("Heiti SC"), local("${windowsName}");
  size-adjust: ${(ratio * 200).toFixed(2)}%;
  unicode-range: U+2E80-303E, U+3041-33FF, U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF, U+FE30-FE4F, U+FF01-FF60, U+FFE0-FFE6;
}
`

export function applyLayout(dom: HTMLElement, settings: EditorSettings): void {
  dom.style.setProperty('--md-font-size', `${settings.editorFontSize}px`)
  dom.style.setProperty('--md-content-width', settings.contentWidth > 0 ? `${settings.contentWidth}px` : '100%')
}
