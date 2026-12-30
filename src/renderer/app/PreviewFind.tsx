import { t } from '@shared/i18n'
import { keyLabel } from './keyLabel'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { Icon } from './icons'
import { app } from './instance'
import { useApp } from './store'
import { findRanges } from './findRanges'

/** Find bar for reading mode. Uses the CSS Custom Highlight API, so the rendered DOM is never touched. */
export function PreviewFind({ host }: { host: RefObject<HTMLDivElement | null> }) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [ranges, setRanges] = useState<Range[]>([])
  const input = useRef<HTMLInputElement>(null)
  // A new outline array means the preview has been rendered again.
  const rendered = useApp((s) => s.outline)

  useEffect(() => {
    input.current?.focus()
    return () => {
      CSS.highlights.delete('find')
      CSS.highlights.delete('find-current')
    }
  }, [])

  useEffect(() => {
    const t = setTimeout(() => {
      const found = host.current ? findRanges(host.current, query) : []
      setRanges(found)
      setIndex((i) => Math.min(i, Math.max(0, found.length - 1)))
    }, 80)
    return () => clearTimeout(t)
  }, [query, rendered, host])

  useEffect(() => {
    CSS.highlights.set('find', new Highlight(...ranges))
    const current = ranges[index]
    CSS.highlights.set('find-current', current ? new Highlight(current) : new Highlight())
    current?.startContainer.parentElement?.scrollIntoView({ block: 'center' })
  }, [ranges, index])

  const step = (d: number): void => {
    if (ranges.length) setIndex((index + d + ranges.length) % ranges.length)
  }
  return (
    <div className="find-bar" role="search">
      <input ref={input} className="input" value={query} placeholder={t('find.inDocument')} spellCheck={false}
        onChange={(e) => { setQuery(e.target.value); setIndex(0) }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') step(e.shiftKey ? -1 : 1)
          if (e.key === 'Escape') { e.preventDefault(); app.setPreviewFind(false) }
        }} />
      <span className="find-count">{query ? (ranges.length ? `${index + 1}/${ranges.length}` : t('find.none')) : ''}</span>
      <button className="icon-btn small" title={`${t('find.previous')}  ${keyLabel('⇧↩')}`} onClick={() => step(-1)}><Icon name="up" size={14} /></button>
      <button className="icon-btn small" title={`${t('find.next')}  ${keyLabel('↩')}`} onClick={() => step(1)}><Icon name="down" size={14} /></button>
      <button className="icon-btn small" title={`${t('common.close')}  Esc`} onClick={() => app.setPreviewFind(false)}><Icon name="close" size={12} /></button>
    </div>
  )
}
