import { app as electronApp, Menu, type MenuItemConstructorOptions } from 'electron'
import { basename, dirname } from 'node:path'
import { t } from '@shared/i18n'
import type { AppCommand } from '@shared/types'

interface MenuActions {
  command(cmd: AppCommand): void
  openRecent(path: string): void
  clearRecent(): void
}

export function installMenu(recent: string[], actions: MenuActions): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(recent, actions)))
}

const separator: MenuItemConstructorOptions = { type: 'separator' }

export function menuTemplate(
  recent: string[],
  actions: MenuActions,
  mac = process.platform === 'darwin'
): MenuItemConstructorOptions[] {
  const item = (cmd: AppCommand, accelerator?: string): MenuItemConstructorOptions => ({
    id: cmd,
    label: cmd === 'file.reveal' ? t(mac ? 'reveal.mac' : 'reveal.windows') : t(`cmd.${cmd}`),
    accelerator: mac ? accelerator : accelerator?.replace('Cmd', 'Ctrl'),
    // Elsewhere the page handles shortcuts, see renderer/app/platform.ts; the menu only shows them.
    ...(!mac && { registerAccelerator: false }),
    click: () => actions.command(cmd)
  })
  const app = t('app.name')
  const settings = item('app.settings', 'Cmd+,')
  const about: MenuItemConstructorOptions = { label: t('menu.about', { app }), role: 'about' }

  const appMenu: MenuItemConstructorOptions = {
    label: app,
    submenu: [
      about,
      separator,
      settings,
      separator,
      { label: t('menu.services'), role: 'services' },
      separator,
      { label: t('menu.hide', { app }), role: 'hide' },
      { label: t('menu.hideOthers'), role: 'hideOthers' },
      { label: t('menu.showAll'), role: 'unhide' },
      separator,
      { label: t('menu.quit', { app }), role: 'quit' }
    ]
  }

  return [
    ...(mac ? [appMenu] : []),
    {
      label: t('group.file'),
      submenu: [
        item('file.new', 'Cmd+N'),
        item('file.open', 'Cmd+O'),
        item('file.openFolder', 'Cmd+Shift+O'),
        {
          label: t('menu.recent'),
          submenu: [
            ...recent.map((path) => ({
              label: basename(path),
              sublabel: dirname(path),
              toolTip: path,
              click: () => actions.openRecent(path)
            })),
            separator,
            { label: t('menu.clearRecent'), enabled: recent.length > 0, click: () => actions.clearRecent() }
          ]
        },
        item('nav.quickOpen', 'Cmd+P'),
        separator,
        item('file.save', 'Cmd+S'),
        item('file.saveAs', 'Cmd+Shift+S'),
        {
          label: t('menu.export'),
          submenu: [item('file.exportPdf', 'Cmd+Shift+E'), item('file.exportHtml')]
        },
        item('file.copyRich', 'Cmd+Shift+C'),
        item('file.reveal', 'Cmd+Alt+R'),
        separator,
        item('file.closeTab', 'Cmd+W'),
        { label: t('menu.closeWindow'), role: 'close', accelerator: 'CmdOrCtrl+Shift+W' },
        ...(mac ? [] : [separator, settings, separator, { label: t('menu.exit'), role: 'quit' } as const])
      ]
    },
    {
      label: t('group.edit'),
      submenu: [
        item('edit.undo', 'Cmd+Z'),
        item('edit.redo', 'Cmd+Shift+Z'),
        separator,
        { label: t('menu.cut'), role: 'cut' },
        { label: t('menu.copy'), role: 'copy' },
        { label: t('menu.paste'), role: 'paste' },
        { label: t('menu.pastePlain'), role: 'pasteAndMatchStyle' },
        { label: t('menu.selectAll'), role: 'selectAll' },
        separator,
        item('edit.find', 'Cmd+F'),
        item('edit.replace', 'Cmd+Alt+F'),
        item('nav.searchFolder', 'Cmd+Shift+F'),
        ...(mac ? [separator, item('app.dictate', 'Cmd+Shift+D')] : [])
      ]
    },
    {
      label: t('group.format'),
      submenu: [
        item('format.bold', 'Cmd+B'),
        item('format.italic', 'Cmd+I'),
        item('format.strike', 'Cmd+Shift+X'),
        item('format.code', 'Cmd+E'),
        item('format.link', 'Cmd+K'),
        separator,
        item('format.paragraph', 'Cmd+Alt+0'),
        item('format.h1', 'Cmd+Alt+1'),
        item('format.h2', 'Cmd+Alt+2'),
        item('format.h3', 'Cmd+Alt+3'),
        item('format.h4', 'Cmd+Alt+4'),
        separator,
        item('format.orderedList', 'Cmd+Shift+7'),
        item('format.bulletList', 'Cmd+Shift+8'),
        item('format.taskList', 'Cmd+Shift+9'),
        item('format.quote', 'Cmd+Shift+.'),
        separator,
        item('table.format', 'Cmd+Alt+L')
      ]
    },
    {
      label: t('group.insert'),
      submenu: [
        item('insert.image', 'Cmd+Shift+I'),
        item('insert.table', 'Cmd+Alt+T'),
        item('insert.diagram', 'Cmd+Alt+G'),
        item('insert.codeBlock', 'Cmd+Alt+C'),
        item('insert.math', 'Cmd+Shift+M'),
        item('insert.hr', 'Cmd+Alt+-')
      ]
    },
    {
      label: t('group.view'),
      submenu: [
        item('view.edit', 'Cmd+1'),
        item('view.split', 'Cmd+2'),
        item('view.read', 'Cmd+3'),
        separator,
        item('view.toggleSidebar', 'Cmd+\\'),
        item('view.focusMode', 'Cmd+Shift+Enter'),
        item('view.typewriter'),
        item('view.wordCount', 'Cmd+Alt+W'),
        item('nav.commandPalette', 'Cmd+Shift+P'),
        separator,
        item('view.zoomIn', 'Cmd+='),
        // Cmd+Shift+= is how "+" is typed on most layouts.
        { ...item('view.zoomIn', 'Cmd+Plus'), visible: false, acceleratorWorksWhenHidden: true },
        item('view.zoomOut', 'Cmd+-'),
        item('view.zoomReset', 'Cmd+0'),
        separator,
        { label: t('menu.fullScreen'), role: 'togglefullscreen' },
        ...(electronApp.isPackaged
          ? []
          : [
              separator,
              { label: t('menu.reload'), role: 'reload' } as const,
              { label: t('menu.devTools'), role: 'toggleDevTools' } as const
            ])
      ]
    },
    {
      label: t('menu.window'),
      role: 'window',
      submenu: [
        { label: t('menu.minimize'), role: 'minimize' },
        ...(mac ? [{ label: t('menu.zoom'), role: 'zoom' } as const] : []),
        separator,
        item('nav.nextTab', 'Ctrl+Tab'),
        item('nav.prevTab', 'Ctrl+Shift+Tab'),
        ...(mac ? [separator, { label: t('menu.front'), role: 'front' } as const] : [])
      ]
    },
    {
      label: t('menu.help'),
      role: 'help',
      submenu: [item('app.shortcuts', 'Cmd+/'), ...(mac ? [] : [separator, about])]
    }
  ]
}
