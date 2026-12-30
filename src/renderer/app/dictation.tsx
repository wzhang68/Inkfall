import { useEffect } from 'react'
import { t } from '@shared/i18n'
import { Icon } from './icons'
import { isMac } from './keyLabel'
import { app } from './instance'
import { store, useApp } from './store'

/** Shorter presses are taps or the start of an Option combination. */
const HOLD_DELAY = 250
const BARS = [0.45, 0.75, 1, 0.75, 0.45]

/** Hold the right Option key to talk, release to insert. Esc cancels any session. */
export function useHoldToTalk(): void {
  useEffect(() => {
    if (!isMac) return
    let timer = 0
    const holding = (): boolean => store.get().dictation?.mode === 'hold'
    const down = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && store.get().dictation) {
        e.preventDefault()
        e.stopPropagation()
        app.cancelDictation()
        return
      }
      if (e.repeat) return
      clearTimeout(timer)
      if (e.code === 'AltRight' && !e.metaKey && !e.ctrlKey && !e.shiftKey && !store.get().overlay && !store.get().diagram) {
        timer = window.setTimeout(() => app.startDictation('hold'), HOLD_DELAY)
      }
    }
    const up = (e: KeyboardEvent): void => {
      if (e.code !== 'AltRight') return
      clearTimeout(timer)
      if (holding()) app.finishDictation()
    }
    const blur = (): void => {
      clearTimeout(timer)
      if (!holding()) return
      if (store.get().dictation?.phase === 'starting') app.detachDictation()
      else app.finishDictation()
    }
    // Capture phase: the editor must not see Esc while it cancels dictation.
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', blur)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', blur)
    }
  }, [])
}

export function DictationBar() {
  const d = useApp((s) => s.dictation)
  if (!d) return null
  const hint = {
    starting: t('dictation.starting'),
    listening: `${t(d.mode === 'hold' ? 'dictation.release' : 'dictation.listening')} · ${t(d.onDevice ? 'dictation.onDevice' : 'dictation.server')}`,
    finishing: t('dictation.finishing')
  }[d.phase]
  return (
    <div className="dictation" role="status" aria-label={t('cmd.app.dictate')} onMouseDown={(e) => e.preventDefault()}>
      {d.text && <p className="dictation-text" ref={(el) => { if (el) el.scrollTop = el.scrollHeight }}>{d.text}</p>}
      <div className="dictation-row">
        <span className="meter" aria-hidden>
          {BARS.map((b, i) => <i key={i} style={{ transform: `scaleY(${0.14 + 0.86 * b * d.level})` }} />)}
        </span>
        <span className="hint">{hint}</span>
        <button className="icon-btn" title={`${t('common.cancel')}  Esc`} onClick={() => app.cancelDictation()}><Icon name="close" size={14} /></button>
        <button className="icon-btn" title={t('dictation.insert')} disabled={d.phase !== 'listening'} onClick={() => app.finishDictation()}><Icon name="check" /></button>
      </div>
    </div>
  )
}
