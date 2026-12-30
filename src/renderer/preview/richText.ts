import { buildArticle } from './export'
import type { RichText } from './types'

/**
 * Word, mail programs and web editors drop style sheets when pasting, so every element carries its own
 * style. Colours are those of the light theme in tokens.css.
 */
const STYLES: [string, string][] = [
  ['h1', 'font-size:24px;font-weight:600;margin:24px 0 12px'],
  ['h2', 'font-size:20px;font-weight:600;margin:22px 0 10px'],
  ['h3', 'font-size:17px;font-weight:600;margin:18px 0 8px'],
  ['h4, h5, h6', 'font-size:15px;font-weight:600;margin:16px 0 8px'],
  ['p', 'margin:0 0 12px;line-height:1.75'],
  ['li', 'line-height:1.75'],
  ['a', 'color:#0f6cbd'],
  ['blockquote', 'margin:0 0 12px;padding:2px 14px;border-left:3px solid #dfe2e6;color:#59636e'],
  ['.md-alert', 'margin:0 0 12px;padding:8px 14px;border-left:3px solid #0f6cbd;background:#f4f5f7'],
  ['.md-alert-title', 'font-weight:600;margin:0 0 4px'],
  ['pre', 'margin:0 0 12px;padding:12px 14px;background:#f4f5f7;font:13px/1.6 Menlo,Consolas,monospace;white-space:pre-wrap'],
  [':not(pre) > code', 'padding:1px 5px;background:#f4f5f7;font-family:Menlo,Consolas,monospace;font-size:0.9em'],
  ['table', 'border-collapse:collapse;margin:0 0 12px'],
  ['th, td', 'border:1px solid #dfe2e6;padding:6px 12px'],
  ['th', 'background:#f4f5f7;font-weight:600'],
  ['img', 'max-width:100%'],
  ['.hljs-keyword', 'color:#a626a4'],
  ['.hljs-string', 'color:#2f7d32'],
  ['.hljs-number', 'color:#b35c00'],
  ['.hljs-comment', 'color:#7b8490'],
  ['.hljs-title', 'color:#0f62c4']
]

export const copyableHtml: RichText = async (source, docPath) => {
  const article = await buildArticle(source, docPath)
  for (const el of article.querySelectorAll('.md-front-matter, .md-code-lang, .md-footnote-back')) el.remove()
  replaceFormulas(article)
  replaceTasks(article)
  await Promise.all([...article.querySelectorAll('.md-diagram svg')].map(replaceDiagram))
  inlineStyles(article)
  return article.innerHTML
}

/** KaTeX output is meaningless without its style sheet; other programs understand TeX or nothing. */
function replaceFormulas(article: HTMLElement): void {
  for (const math of article.querySelectorAll('.katex-display, .katex')) {
    if (!math.isConnected && !article.contains(math)) continue
    const tex = math.querySelector('annotation')?.textContent?.trim()
    if (!tex) continue
    const display = math.classList.contains('katex-display')
    const el = article.ownerDocument.createElement(display ? 'p' : 'span')
    el.textContent = display ? `$$${tex}$$` : `$${tex}$`
    math.replaceWith(el)
  }
}

function replaceTasks(article: HTMLElement): void {
  for (const box of article.querySelectorAll('input.md-task')) {
    box.closest('li')?.setAttribute('style', 'list-style:none')
    box.replaceWith(box.hasAttribute('checked') ? '☑ ' : '☐ ')
  }
}

const SCALE = 2

/** Few programs accept SVG from the clipboard, so diagrams become pictures. */
async function replaceDiagram(svg: Element): Promise<void> {
  const [, , width, height] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number)
  if (!width || !height) return
  const copy = svg.cloneNode(true) as SVGElement
  copy.setAttribute('width', String(width * SCALE))
  copy.setAttribute('height', String(height * SCALE))
  copy.style.maxWidth = copy.style.minWidth = ''
  const picture = new Image()
  picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`
  await picture.decode()
  const canvas = document.createElement('canvas')
  canvas.width = width * SCALE
  canvas.height = height * SCALE
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
  const img = svg.ownerDocument.createElement('img')
  img.src = canvas.toDataURL('image/png')
  img.width = Math.round(width)
  svg.replaceWith(img)
}

function inlineStyles(article: HTMLElement): void {
  for (const [selector, style] of STYLES) {
    for (const el of article.querySelectorAll(selector)) {
      const own = el.getAttribute('style')
      el.setAttribute('style', own ? `${style};${own}` : style)
    }
  }
  for (const el of article.querySelectorAll('[class], [id]')) {
    el.removeAttribute('class')
    el.removeAttribute('id')
  }
  // In-page links lead nowhere outside the document.
  for (const a of article.querySelectorAll('a[href^="#"]')) a.replaceWith(...a.childNodes)
}
