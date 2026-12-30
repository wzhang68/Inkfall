import createDOMPurify, { type Config } from 'dompurify'
import { MARKER_ATTR, parseMarker, stripOwn } from './marker'

/** For the document: Markdown output mixed with whatever raw HTML it contains. */
const documentPurify = createDOMPurify(window)
/** For markup made by KaTeX, highlight.js and Mermaid, which keeps its classes and styles. */
const widgetPurify = createDOMPurify(window)

const DOCUMENT_CONFIG: Config = {
  USE_PROFILES: { html: true, svg: true, svgFilters: true },
  ADD_ATTR: [MARKER_ATTR],
  ALLOW_DATA_ATTR: false,
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|file):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'option', 'optgroup', 'fieldset', 'dialog', 'marquee', 'template', 'slot'],
  FORBID_ATTR: ['srcset', 'autoplay', 'popover', 'popovertarget', 'popovertargetaction', 'hidden', 'tabindex', 'inert', 'for'],
  RETURN_DOM_FRAGMENT: true
}

const WIDGET_CONFIG: Config = {
  USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
  ADD_TAGS: ['semantics', 'annotation'],
  ALLOW_DATA_ATTR: false,
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'img'],
  RETURN_DOM_FRAGMENT: true
}

/** Style properties raw HTML may use: looks, not placement. */
const ALLOWED_STYLES = new Set(
  (
    'color background-color text-align text-decoration text-indent font-size font-weight font-style font-family line-height ' +
    'letter-spacing white-space vertical-align width height max-width max-height min-width min-height margin margin-top ' +
    'margin-right margin-bottom margin-left padding padding-top padding-right padding-bottom padding-left border border-top ' +
    'border-right border-bottom border-left border-color border-style border-width border-radius border-collapse border-spacing ' +
    'float clear display flex flex-direction flex-wrap justify-content align-items gap list-style-type object-fit opacity ' +
    'fill stroke stroke-width'
  ).split(' ')
)
const UNSAFE_STYLE_VALUE = /url\s*\(|image-set|expression|var\s*\(|\\|(?:^|\s)-[\d.]/i

documentPurify.addHook('uponSanitizeAttribute', (node, data) => {
  const { attrName, attrValue } = data
  if (attrName === MARKER_ATTR) data.keepAttr = parseMarker(attrValue) !== null
  else if (attrName === 'class') keepOrDrop(data, attrValue.split(/\s+/).map(stripOwn).filter(Boolean).join(' '))
  else if (attrName === 'style') keepOrDrop(data, safeStyle(attrValue))
  else if (attrName === 'id' || attrName === 'name') {
    // Like GitHub: anchors in raw HTML keep working through a prefix but cannot take a name of ours.
    const isAnchor = attrName === 'id' || node.nodeName === 'A'
    keepOrDrop(data, stripOwn(attrValue) ?? (isAnchor && attrValue ? userId(attrValue) : ''))
  } else if (attrValue.includes('url(#')) data.attrValue = attrValue.replaceAll('url(#', 'url(#user-content-')
})

export function userId(id: string): string {
  return `user-content-${id}`
}

function keepOrDrop(data: { attrValue: string; keepAttr: boolean }, value: string): void {
  data.attrValue = value
  data.keepAttr = value !== ''
}

function safeStyle(style: string): string {
  return style
    .split(';')
    .map((declaration) => {
      const colon = declaration.indexOf(':')
      const property = declaration.slice(0, colon).trim().toLowerCase()
      const value = declaration.slice(colon + 1).trim()
      if (!ALLOWED_STYLES.has(property) || !value) return ''
      if (UNSAFE_STYLE_VALUE.test(value) || (property === 'display' && /none/i.test(value))) return ''
      return `${property}: ${value}`
    })
    .filter(Boolean)
    .join('; ')
}

export function sanitizeDocument(html: string): DocumentFragment {
  return documentPurify.sanitize(html, DOCUMENT_CONFIG) as unknown as DocumentFragment
}

export function sanitizeWidget(html: string): DocumentFragment {
  return widgetPurify.sanitize(html, WIDGET_CONFIG) as unknown as DocumentFragment
}
