import { t } from '@shared/i18n'
import { resolveAsset } from './assets'

/** Images that failed to load, each remembered by the placeholder shown instead. */
const replaced = new WeakMap<Element, HTMLImageElement>()

/**
 * Resolves the sources of images and videos below root and shows placeholders for images that are
 * known not to load, so an edited block does not flash a broken image on every keystroke.
 */
export function prepareMedia(root: ParentNode, docPath: string | null, brokenUrls: ReadonlySet<string>): void {
  for (const element of root.querySelectorAll('img, video, audio, source')) {
    const src = element.getAttribute('src')
    const url = src === null ? null : resolveAsset(src, docPath)
    if (element instanceof HTMLImageElement) {
      element.decoding = 'async'
      if (url === null || brokenUrls.has(url)) {
        const placeholder = createPlaceholder(element, src ?? '')
        if (url !== null) setSource(element, url)
        element.replaceWith(placeholder)
        continue
      }
    }
    if (url === null) element.removeAttribute('src')
    else setSource(element, url)
    if (element instanceof HTMLVideoElement || element instanceof HTMLAudioElement) element.controls = true
  }
}

/** The path as written is kept for the placeholder; the src attribute no longer shows it. */
const originalSource = new WeakMap<Element, string>()

function setSource(element: Element, url: string): void {
  const src = element.getAttribute('src')
  if (src !== null) originalSource.set(element, src)
  if (url !== src) element.setAttribute('src', url)
}

/** The src attribute as written in the document. */
export function sourceOf(element: Element): string {
  return originalSource.get(element) ?? element.getAttribute('src') ?? ''
}

export function showPlaceholder(image: HTMLImageElement): void {
  image.replaceWith(createPlaceholder(image, sourceOf(image)))
}

/** Tries again to load the images behind the placeholders below root. */
export function retryImages(root: ParentNode, onLoaded: (url: string) => void): void {
  for (const placeholder of root.querySelectorAll('.md-image-missing')) {
    const image = replaced.get(placeholder)
    const url = image?.getAttribute('src')
    if (!image || !url || originalSource.get(image) === undefined) continue
    const probe = new Image()
    probe.onload = () => {
      onLoaded(url)
      const fresh = image.cloneNode(true) as HTMLImageElement
      originalSource.set(fresh, originalSource.get(image)!)
      if (placeholder.isConnected) placeholder.replaceWith(fresh)
    }
    probe.src = url
  }
}

function createPlaceholder(image: HTMLImageElement, src: string): HTMLElement {
  const placeholder = document.createElement('span')
  placeholder.className = 'md-image-missing'
  const path = src.startsWith('data:') ? '' : readable(src)
  placeholder.textContent = image.alt || path || t('preview.image')
  placeholder.title = path ? `${t('preview.imageBroken')}: ${path}` : t('preview.imageBroken')
  replaced.set(placeholder, image)
  return placeholder
}

function readable(src: string): string {
  try {
    return decodeURIComponent(src)
  } catch {
    return src
  }
}
