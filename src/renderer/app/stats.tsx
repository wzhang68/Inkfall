import { useEffect, useMemo, useState } from 'react'
import { formatNumber, language, t, type Key } from '@shared/i18n'
import { countSelection } from '../preview'
import type { TextStats } from '../preview/types'
import { tooltip } from './commands'
import { app } from './instance'
import { useApp } from './store'

/** Selected text of whichever pane it is in; selecting in the preview counts too. */
function useSelectionStats(): TextStats | null {
  const inEditor = useApp((s) => (s.viewMode === 'read' ? '' : (s.cursor?.selectedText ?? '')))
  const [inPreview, setInPreview] = useState('')
  useEffect(() => {
    const read = (): void => {
      const sel = document.getSelection()
      const node = sel && !sel.isCollapsed ? sel.anchorNode : null
      setInPreview(node?.parentElement?.closest('.pane-preview') ? sel!.toString() : '')
    }
    document.addEventListener('selectionchange', read)
    return () => document.removeEventListener('selectionchange', read)
  }, [])
  const text = inPreview || inEditor
  return useMemo(() => {
    const stats = text.trim() ? countSelection(text) : null
    return stats?.chars ? stats : null
  }, [text])
}

function GoalBar({ words, goal }: { words: number; goal: number }) {
  return (
    <span className={`goal${words >= goal ? ' done' : ''}`}>
      <i style={{ width: `${Math.min(100, (words / goal) * 100)}%` }} />
    </span>
  )
}

/** Status bar item; opens the panel. */
export function WordCount() {
  const { words, minutes } = useApp((s) => s.counts)
  const goal = useApp((s) => s.settings.wordGoal)
  const open = useApp((s) => s.statsOpen)
  const selection = useSelectionStats()
  return (
    <>
      <button className="word-count" title={tooltip('view.wordCount')} aria-expanded={open} onClick={() => app.run('view.wordCount')}>
        {selection ? t('status.wordsSelected', { part: selection.words, n: words }) : goal ? t('status.wordsGoal', { n: words, goal }) : t('status.words', { n: words })}
        {goal > 0 && <GoalBar words={words} goal={goal} />}
      </button>
      {minutes > 0 && <span>{t('status.reading', { n: minutes })}</span>}
    </>
  )
}

export function StatsPanel() {
  const open = useApp((s) => s.statsOpen && s.activeId !== null)
  return open ? <Panel /> : null
}

function Panel() {
  const all = useApp((s) => s.counts)
  const goal = useApp((s) => s.settings.wordGoal)
  const selected = useSelectionStats()

  // Stays open while writing or selecting; Esc closes it unless something else wants the key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) app.setStatsOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Only of interest to people who write Chinese or Japanese.
  const showCjk = all.cjk > 0 || language() === 'zh' || language() === 'ja'
  const rows: [Key, number, number | undefined][] = [
    ['stats.words', all.words, selected?.words],
    ...(showCjk ? [
      ['stats.withPunctuation', all.withPunctuation, selected?.withPunctuation],
      ['stats.cjk', all.cjk, selected?.cjk],
      ['stats.latin', all.latin, selected?.latin]
    ] as [Key, number, number | undefined][] : []),
    ['stats.chars', all.chars, selected?.chars]
  ]
  const left = goal - all.words
  return (
    <section className="stats" aria-label={t('cmd.view.wordCount')}>
      <h2>{t('cmd.view.wordCount')}</h2>
      <table>
        {selected && <thead><tr><th /><th scope="col">{t('stats.selected')}</th><th scope="col">{t('stats.all')}</th></tr></thead>}
        <tbody>
          {rows.map(([label, total, part]) => (
            <tr key={label}><th scope="row">{t(label)}</th>{selected && <td>{formatNumber(part ?? 0)}</td>}<td>{formatNumber(total)}</td></tr>
          ))}
          <tr><th scope="row">{t('stats.paragraphs')}</th>{selected && <td />}<td>{formatNumber(all.paragraphs)}</td></tr>
          <tr><th scope="row">{t('stats.readingTime')}</th>{selected && <td>{t('stats.minutes', { n: selected.minutes })}</td>}<td>{t('stats.minutes', { n: all.minutes })}</td></tr>
        </tbody>
      </table>
      <div className="stats-goal">
        <label>
          <span>{t('stats.goal')}</span>
          <GoalInput value={goal} />
        </label>
        {goal > 0 && (
          <>
            <GoalBar words={all.words} goal={goal} />
            <p>{left > 0
              ? t('stats.progress', { percent: Math.floor((all.words / goal) * 100), n: left })
              : left < 0 ? t('stats.over', { n: -left }) : t('stats.reached')}</p>
          </>
        )}
      </div>
      <p>{t('stats.note')}</p>
    </section>
  )
}

function GoalInput({ value }: { value: number }) {
  const [text, setText] = useState(value ? String(value) : '')
  const commit = (): void => {
    const goal = Math.min(10_000_000, Number(text.replace(/\D/g, '')))
    setText(goal ? String(goal) : '')
    if (goal !== value) void app.updateSettings({ wordGoal: goal })
  }
  return (
    <input className="input" inputMode="numeric" value={text} placeholder={t('stats.noGoal')} onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) commit() }} />
  )
}
