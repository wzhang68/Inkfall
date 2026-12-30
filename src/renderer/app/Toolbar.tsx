import type { ReactNode } from 'react'
import { t } from '@shared/i18n'
import type { AppCommand } from '@shared/types'
import { tooltip } from './commands'
import { Icon } from './icons'
import { isMac } from './keyLabel'
import { app } from './instance'
import { useApp } from './store'

const GROUPS: [AppCommand, ReactNode][][] = [
  [['format.h1', <b>H1</b>], ['format.h2', <b>H2</b>], ['format.h3', <b>H3</b>]],
  [['format.bold', <b>B</b>], ['format.italic', <i>I</i>], ['format.strike', <s>S</s>], ['format.code', <Icon name="code" />]],
  [['format.bulletList', <Icon name="bullet" />], ['format.orderedList', <Icon name="ordered" />], ['format.taskList', <Icon name="task" />], ['format.quote', <Icon name="quote" />]],
  [['format.link', <Icon name="link" />], ['insert.image', <Icon name="image" />], ['insert.table', <Icon name="table" />], ['insert.diagram', <Icon name="diagram" />], ['insert.codeBlock', <Icon name="codeBlock" />], ['insert.math', <i>ƒx</i>]]
]

export function Toolbar() {
  const dictating = useApp((s) => s.dictation !== null)
  return (
    <div className="toolbar" role="toolbar" aria-label={t('group.format')}>
      {GROUPS.map((g, i) => (
        <div className="toolbar-group" key={i}>
          {g.map(([cmd, content]) => (
            // preventDefault keeps focus and selection in the editor
            <button key={cmd} title={tooltip(cmd)} aria-label={tooltip(cmd)} tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()} onClick={() => app.run(cmd)}>
              {content}
            </button>
          ))}
        </div>
      ))}
      {isMac && <button className="toolbar-mic" title={t('toolbar.holdToTalk', { label: tooltip('app.dictate') })} aria-label={t('cmd.app.dictate')} aria-pressed={dictating} tabIndex={-1}
        onMouseDown={(e) => e.preventDefault()} onClick={() => app.run('app.dictate')}>
        <Icon name="mic" />
      </button>}
    </div>
  )
}
