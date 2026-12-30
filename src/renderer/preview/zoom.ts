import { t } from '@shared/i18n'
/** Shows an image over the whole window until Esc or a click. Returns a function that closes it. */
export function openZoom(source: HTMLImageElement): () => void {
  const overlay = document.createElement('div')
  overlay.className = 'md-zoom'
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', source.alt || t('preview.image'))
  overlay.tabIndex = -1
  const image = document.createElement('img')
  image.src = source.currentSrc || source.src
  image.alt = source.alt
  overlay.append(image)

  const previousFocus = document.activeElement
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    // Nothing else in the app should react to this Esc.
    event.preventDefault()
    event.stopImmediatePropagation()
    close()
  }
  const close = () => {
    if (!overlay.isConnected) return
    window.removeEventListener('keydown', onKeyDown, true)
    overlay.remove()
    if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true })
  }
  overlay.addEventListener('click', close)
  window.addEventListener('keydown', onKeyDown, true)
  document.body.append(overlay)
  overlay.focus()
  return close
}
