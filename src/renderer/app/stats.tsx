import { useEffect, useMemo, useState } from 'react'
import { countSelection } from '../preview'
import type { TextStats } from '../preview/types'
import { tooltip } from './commands'
import { app } from './instance'
import { useApp } from './store'

const format = (n: number): string => n.toLocaleString('zh-CN')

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
        {selection ? `已选 ${format(selection.words)} / ${format(words)} 字` : goal ? `${format(words)} / ${format(goal)} 字` : `${format(words)} 字`}
        {goal > 0 && <GoalBar words={words} goal={goal} />}
      </button>
      {minutes > 0 && <span>约 {minutes} 分钟读完</span>}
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

  const rows: [string, number, number | undefined][] = [
    ['字数', all.words, selected?.words],
    ['含中文标点', all.withPunctuation, selected?.withPunctuation],
    ['中文字', all.cjk, selected?.cjk],
    ['英文单词和数字', all.latin, selected?.latin],
    ['字符（不含空格）', all.chars, selected?.chars]
  ]
  const left = goal - all.words
  return (
    <section className="stats" aria-label="字数统计">
      <h2>字数统计</h2>
      <table>
        {selected && <thead><tr><th /><th scope="col">选中</th><th scope="col">全文</th></tr></thead>}
        <tbody>
          {rows.map(([label, total, part]) => (
            <tr key={label}><th scope="row">{label}</th>{selected && <td>{format(part ?? 0)}</td>}<td>{format(total)}</td></tr>
          ))}
          <tr><th scope="row">段落</th>{selected && <td />}<td>{format(all.paragraphs)}</td></tr>
          <tr><th scope="row">阅读时间</th>{selected && <td>{selected.minutes} 分钟</td>}<td>{all.minutes} 分钟</td></tr>
        </tbody>
      </table>
      <div className="stats-goal">
        <label>
          <span>每篇目标字数</span>
          <GoalInput value={goal} />
        </label>
        {goal > 0 && (
          <>
            <GoalBar words={all.words} goal={goal} />
            <p>{left > 0 ? `已完成 ${Math.floor((all.words / goal) * 100)}%，还差 ${format(left)} 字` : left < 0 ? `已达到目标，多出 ${format(-left)} 字` : '刚好达到目标'}</p>
          </>
        )}
      </div>
      <p>不计入公式、图表和文档属性；和 Word 对比时看“含中文标点”。</p>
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
    <input className="input" inputMode="numeric" value={text} placeholder="不设目标" onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) commit() }} />
  )
}
