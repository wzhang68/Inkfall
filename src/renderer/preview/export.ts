import { ASSET_SCHEME } from '@shared/types'
import tokensCss from '../tokens.css?inline'
import previewCss from './preview.css?inline'
import { drawDiagrams } from './diagrams'
import { parseDocument } from './document'
import { escapeHtml } from './engine'
import { showPlaceholder, sourceOf } from './images'
import { detectLanguage } from './language'
import { HEADING_ATTR, LINE_ATTR, LINE_END_ATTR, materialize } from './materialize'
import type { ExportDocument } from './types'

/** The rendered document outside the page: images embedded, diagrams drawn, no app-only attributes. */
export async function buildArticle(source: string, docPath: string | null): Promise<HTMLElement> {
  // In a document of their own the images do not start loading.
  const article = document.implementation.createHTMLDocument().createElement('article')
  article.className = 'md-body'
  const blocks = materialize(parseDocument(source).blocks, { docPath, mode: 'export', brokenUrls: new Set() })
  for (const nodes of blocks) article.append(...nodes, '\n')

  await Promise.all([drawDiagrams(article, false), inlineImages(article)])
  for (const attribute of [LINE_ATTR, LINE_END_ATTR, HEADING_ATTR]) {
    for (const element of article.querySelectorAll(`[${attribute}]`)) element.removeAttribute(attribute)
  }
  return article
}

export const exportDocument: ExportDocument = async (source, { title, docPath }) => {
  const article = await buildArticle(source, docPath)
  const css = [tokensCss, previewCss]
  if (article.querySelector('.katex')) css.push((await import('./katexCss')).katexCssWithFonts())
  return `<!doctype html>
<html lang="${detectLanguage(source)}" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${css.join('\n')}</style>
</head>
<body class="md-export">
${article.outerHTML}
</body>
</html>
`
}

async function inlineImages(root: Element): Promise<void> {
  const requests = new Map<string, Promise<string | null>>()
  const load = (url: string) => {
    let request = requests.get(url)
    if (!request) requests.set(url, (request = fetchDataUrl(url)))
    return request
  }
  await Promise.all(
    [...root.querySelectorAll('img')].map(async (image) => {
      const url = image.getAttribute('src') ?? ''
      if (!url.startsWith(`${ASSET_SCHEME}:`)) return
      const dataUrl = await load(url)
      if (dataUrl) image.setAttribute('src', dataUrl)
      else showPlaceholder(image)
    })
  )
  // Videos are too large to embed; their links stay as they were written.
  for (const media of root.querySelectorAll('video, audio, source')) {
    if (media.getAttribute('src')?.startsWith(`${ASSET_SCHEME}:`)) media.setAttribute('src', sourceOf(media))
  }
}

async function fetchDataUrl(url: string): Promise<string | null> {
  try {
    const response = await fetch(url)
    if (!response.ok) return null
    const blob = await response.blob()
    return await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}
