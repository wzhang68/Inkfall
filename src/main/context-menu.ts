import { clipboard, Menu, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions } from 'electron'
import { t } from '@shared/i18n'

/** Default context menu; not shown where the page handles the contextmenu event itself. */
export function showContextMenu(win: BrowserWindow, params: ContextMenuParams): void {
  const items: MenuItemConstructorOptions[] = []
  const { editFlags, linkURL } = params
  if (params.isEditable) {
    for (const word of params.dictionarySuggestions.slice(0, 5)) {
      items.push({ label: word, click: () => win.webContents.replaceMisspelling(word) })
    }
    if (items.length > 0) items.push({ type: 'separator' })
    items.push(
      { label: t('menu.cut'), role: 'cut', enabled: editFlags.canCut },
      { label: t('menu.copy'), role: 'copy', enabled: editFlags.canCopy },
      { label: t('menu.paste'), role: 'paste', enabled: editFlags.canPaste },
      { type: 'separator' },
      { label: t('menu.selectAll'), role: 'selectAll' }
    )
  } else {
    if (params.selectionText.trim()) items.push({ label: t('menu.copy'), role: 'copy' })
    if (/^(https?|mailto):/i.test(linkURL)) {
      items.push({ label: t('menu.copyLink'), click: () => clipboard.writeText(linkURL) })
    }
  }
  if (items.length > 0) Menu.buildFromTemplate(items).popup({ window: win })
}
