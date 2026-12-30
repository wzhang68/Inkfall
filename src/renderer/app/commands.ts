import { t } from '@shared/i18n'
import type { AppCommand } from '@shared/types'
import { isMac, keyLabel, revealLabel } from './keyLabel'

type Group = 'file' | 'nav' | 'view' | 'edit' | 'format' | 'insert' | 'app'

export interface CommandInfo {
  id: AppCommand
  /** in the current language */
  readonly label: string
  /** in macOS notation; show it with keyLabel() */
  keys?: string
  group: Group
}

const group = (name: Group, items: [AppCommand, string?][]): CommandInfo[] =>
  items.map(([id, keys]) => ({
    id, keys, group: name,
    get label() { return id === 'file.reveal' ? revealLabel() : t(`cmd.${id}`) }
  }))

/** Labels and shortcuts for the palette, tooltips and the shortcut sheet. Keep in step with src/main/menu.ts. */
export const COMMANDS: CommandInfo[] = [
  ...group('file', [
    ['file.new', '⌘N'],
    ['file.open', '⌘O'],
    ['file.openFolder', '⇧⌘O'],
    ['file.save', '⌘S'],
    ['file.saveAs', '⇧⌘S'],
    ['file.closeTab', '⌘W'],
    ['file.exportPdf', '⇧⌘E'],
    ['file.exportHtml'],
    ['file.copyRich', '⇧⌘C'],
    ['file.reveal', '⌥⌘R']
  ]),
  ...group('nav', [
    ['nav.quickOpen', '⌘P'],
    ['nav.commandPalette', '⇧⌘P'],
    ['nav.searchFolder', '⇧⌘F'],
    ['nav.nextTab', '⌃⇥'],
    ['nav.prevTab', '⌃⇧⇥']
  ]),
  ...group('view', [
    ['view.edit', '⌘1'],
    ['view.split', '⌘2'],
    ['view.read', '⌘3'],
    ['view.toggleSidebar', '⌘\\'],
    ['view.focusMode', '⇧⌘↩'],
    ['view.typewriter'],
    ['view.wordCount', '⌥⌘W'],
    ['view.zoomIn', '⌘='],
    ['view.zoomOut', '⌘-'],
    ['view.zoomReset', '⌘0']
  ]),
  ...group('edit', [
    ['edit.undo', '⌘Z'],
    ['edit.redo', '⇧⌘Z'],
    ['edit.find', '⌘F'],
    ['edit.replace', '⌥⌘F'],
    // Built on Apple's speech recogniser.
    ...(isMac ? [['app.dictate', '⇧⌘D'] as [AppCommand, string]] : [])
  ]),
  ...group('format', [
    ['format.bold', '⌘B'],
    ['format.italic', '⌘I'],
    ['format.strike', '⇧⌘X'],
    ['format.code', '⌘E'],
    ['format.link', '⌘K'],
    ['format.h1', '⌥⌘1'],
    ['format.h2', '⌥⌘2'],
    ['format.h3', '⌥⌘3'],
    ['format.h4', '⌥⌘4'],
    ['format.paragraph', '⌥⌘0'],
    ['format.orderedList', '⇧⌘7'],
    ['format.bulletList', '⇧⌘8'],
    ['format.taskList', '⇧⌘9'],
    ['format.quote', '⇧⌘.']
  ]),
  ...group('insert', [
    ['insert.codeBlock', '⌥⌘C'],
    ['insert.table', '⌥⌘T'],
    ['insert.diagram', '⌥⌘G'],
    ['insert.image', '⇧⌘I'],
    ['insert.math', '⇧⌘M'],
    ['insert.hr', '⌥⌘-'],
    ['table.format', '⌥⌘L']
  ]),
  ...group('app', [
    ['app.settings', '⌘,'],
    ['app.shortcuts', '⌘/']
  ])
]

const byId = new Map(COMMANDS.map((c) => [c.id, c]))

export function tooltip(id: AppCommand): string {
  const c = byId.get(id)
  if (!c) return id
  return c.keys ? `${c.label}  ${keyLabel(c.keys)}` : c.label
}
