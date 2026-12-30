import { clipboard, Menu, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions } from 'electron'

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
      { label: '剪切', role: 'cut', enabled: editFlags.canCut },
      { label: '拷贝', role: 'copy', enabled: editFlags.canCopy },
      { label: '粘贴', role: 'paste', enabled: editFlags.canPaste },
      { type: 'separator' },
      { label: '全选', role: 'selectAll' }
    )
  } else {
    if (params.selectionText.trim()) items.push({ label: '拷贝', role: 'copy' })
    if (/^(https?|mailto):/i.test(linkURL)) {
      items.push({ label: '拷贝链接', click: () => clipboard.writeText(linkURL) })
    }
  }
  if (items.length > 0) Menu.buildFromTemplate(items).popup({ window: win })
}
