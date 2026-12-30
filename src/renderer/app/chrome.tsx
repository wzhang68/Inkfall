import { t } from '@shared/i18n'
import { baseName, dirName } from '@shared/paths'
import { keyLabel } from './keyLabel'
import { app } from './instance'
import { WordCount } from './stats'
import { useApp } from './store'

export function Banner() {
  const doc = useApp((s) => s.docs.find((d) => d.id === s.activeId))
  if (!doc || doc.disk === 'ok') return null
  return (
    <div className="banner" role="status">
      {doc.disk === 'deleted' ? (
        <>
          <span>{t('banner.deleted')}</span>
          <button className="btn" onClick={() => app.run('file.save')}>{t('banner.recreate')}</button>
          <button className="btn" onClick={() => app.run('file.saveAs')}>{t('cmd.file.saveAs')}</button>
        </>
      ) : (
        <>
          <span>{t('banner.changed')}</span>
          <button className="btn" onClick={() => void app.reloadFromDisk(doc.id)}>{t('banner.useDisk')}</button>
          <button className="btn" onClick={() => void app.keepMine(doc.id)}>{t('banner.keepMine')}</button>
        </>
      )}
    </div>
  )
}

export function StatusBar() {
  const doc = useApp((s) => s.docs.find((d) => d.id === s.activeId))
  const cursor = useApp((s) => s.cursor)
  const viewMode = useApp((s) => s.viewMode)
  const sync = useApp((s) => s.settings.syncScroll)
  if (!doc) return null
  return (
    <footer className="statusbar">
      <span className="ellipsis" title={doc.path ?? undefined}>{doc.path ? dirName(doc.path) : t('status.notOnDisk')}</span>
      <span className="spacer" />
      {viewMode === 'split' && (
        <button aria-pressed={sync} title={t('status.syncTitle')} onClick={() => void app.updateSettings({ syncScroll: !sync })}>
          {t(sync ? 'status.syncOn' : 'status.syncOff')}
        </button>
      )}
      {viewMode !== 'read' && cursor && <span>{t('status.position', { line: String(cursor.line), column: String(cursor.column) })}</span>}
      <WordCount />
      <span>{doc.dirty ? t('status.unsaved') : doc.path ? t('status.saved') : ''}</span>
    </footer>
  )
}

export function Welcome() {
  const recent = useApp((s) => s.recent)
  return (
    <div className="welcome">
      <div className="welcome-inner">
        <h1>{t('app.name')}</h1>
        <p>{t('welcome.hint')}</p>
        <div className="welcome-actions">
          <button className="btn primary" onClick={() => app.run('file.open')}>{t('welcome.open')} <kbd>{keyLabel('⌘O')}</kbd></button>
          <button className="btn" onClick={() => app.run('file.openFolder')}>{t('welcome.openFolder')} <kbd>{keyLabel('⇧⌘O')}</kbd></button>
          <button className="btn" onClick={() => app.run('file.new')}>{t('cmd.file.new')} <kbd>{keyLabel('⌘N')}</kbd></button>
        </div>
        {recent.length > 0 && (
          <section>
            <h2>{t('menu.recent')}</h2>
            {recent.slice(0, 8).map((p) => (
              <button key={p} className="recent" title={p} onClick={() => void app.openPath(p)}>
                <span>{baseName(p)}</span><span className="ellipsis">{dirName(p)}</span>
              </button>
            ))}
          </section>
        )}
      </div>
    </div>
  )
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts)
  return (
    <div className="toasts" role="status">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.kind}`} onClick={() => app.dismissToast(toast.id)}>
          <span>{toast.text}</span>
          {toast.action && <button onClick={toast.action.run}>{toast.action.label}</button>}
        </div>
      ))}
    </div>
  )
}
