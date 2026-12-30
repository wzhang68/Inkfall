import css from 'katex/dist/katex.min.css?raw'

// Loaded only for exports with math: the fonts are about 400 KB as text.
const fonts = import.meta.glob<string>('../../../node_modules/katex/dist/fonts/*.woff2', {
  query: '?inline',
  import: 'default',
  eager: true
})

/** KaTeX's stylesheet with its fonts inside; the woff and ttf fallbacks are dropped. */
export function katexCssWithFonts(): string {
  const byName = new Map(Object.entries(fonts).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1), url]))
  return css.replace(/src:url\(fonts\/([^)]+\.woff2)\)[^;}]*/g, (_, name: string) => `src:url(${byName.get(name) ?? ''}) format("woff2")`)
}
