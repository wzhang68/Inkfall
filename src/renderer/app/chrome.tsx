import { APP_NAME } from '@shared/appName'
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
          <span>这个文件已从磁盘上删除或移走，内容仍保留在这里。</span>
          <button className="btn" onClick={() => app.run('file.save')}>重新创建</button>
          <button className="btn" onClick={() => app.run('file.saveAs')}>另存为…</button>
        </>
      ) : (
        <>
          <span>其他程序修改了这个文件，而你这里也有未保存的改动。</span>
          <button className="btn" onClick={() => void app.reloadFromDisk(doc.id)}>用磁盘上的版本</button>
          <button className="btn" onClick={() => void app.keepMine(doc.id)}>保留我的版本</button>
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
      <span className="ellipsis" title={doc.path ?? undefined}>{doc.path ? dirName(doc.path) : '尚未保存到文件'}</span>
      <span className="spacer" />
      {viewMode === 'split' && (
        <button aria-pressed={sync} title="编辑区和预览一起滚动" onClick={() => void app.updateSettings({ syncScroll: !sync })}>
          同步滚动{sync ? '：开' : '：关'}
        </button>
      )}
      {viewMode !== 'read' && cursor && <span>第 {cursor.line} 行，第 {cursor.column} 列</span>}
      <WordCount />
      <span>{doc.dirty ? '未保存' : doc.path ? '已保存' : ''}</span>
    </footer>
  )
}

export function Welcome() {
  const recent = useApp((s) => s.recent)
  return (
    <div className="welcome">
      <div className="welcome-inner">
        <h1>{APP_NAME}</h1>
        <p>把 Markdown 文件或文件夹拖进窗口，或者：</p>
        <div className="welcome-actions">
          <button className="btn primary" onClick={() => app.run('file.open')}>打开文件 <kbd>{keyLabel('⌘O')}</kbd></button>
          <button className="btn" onClick={() => app.run('file.openFolder')}>打开文件夹 <kbd>{keyLabel('⇧⌘O')}</kbd></button>
          <button className="btn" onClick={() => app.run('file.new')}>新建文档 <kbd>{keyLabel('⌘N')}</kbd></button>
        </div>
        {recent.length > 0 && (
          <section>
            <h2>最近打开</h2>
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
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} onClick={() => app.dismissToast(t.id)}>
          <span>{t.text}</span>
          {t.action && <button onClick={t.action.run}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  )
}
