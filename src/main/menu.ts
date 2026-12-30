import { app, Menu, type MenuItemConstructorOptions } from 'electron'
import { basename, dirname } from 'node:path'
import { APP_NAME } from '@shared/appName'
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
  const item = (label: string, cmd: AppCommand, accelerator?: string): MenuItemConstructorOptions => ({
    id: cmd,
    label,
    accelerator: mac ? accelerator : accelerator?.replace('Cmd', 'Ctrl'),
    // Elsewhere the page handles shortcuts, see renderer/app/platform.ts; the menu only shows them.
    ...(!mac && { registerAccelerator: false }),
    click: () => actions.command(cmd)
  })
  const settings = item('设置…', 'app.settings', 'Cmd+,')
  const about: MenuItemConstructorOptions = { label: `关于${APP_NAME}`, role: 'about' }

  const appMenu: MenuItemConstructorOptions = {
    label: APP_NAME,
    submenu: [
      about,
      separator,
      settings,
      separator,
      { label: '服务', role: 'services' },
      separator,
      { label: `隐藏${APP_NAME}`, role: 'hide' },
      { label: '隐藏其他', role: 'hideOthers' },
      { label: '全部显示', role: 'unhide' },
      separator,
      { label: `退出${APP_NAME}`, role: 'quit' }
    ]
  }

  return [
    ...(mac ? [appMenu] : []),
    {
      label: '文件',
      submenu: [
        item('新建', 'file.new', 'Cmd+N'),
        item('打开…', 'file.open', 'Cmd+O'),
        item('打开文件夹…', 'file.openFolder', 'Cmd+Shift+O'),
        {
          label: '最近打开',
          submenu: [
            ...recent.map((path) => ({
              label: basename(path),
              sublabel: dirname(path),
              toolTip: path,
              click: () => actions.openRecent(path)
            })),
            separator,
            { label: '清除菜单', enabled: recent.length > 0, click: () => actions.clearRecent() }
          ]
        },
        item('快速打开…', 'nav.quickOpen', 'Cmd+P'),
        separator,
        item('存储', 'file.save', 'Cmd+S'),
        item('另存为…', 'file.saveAs', 'Cmd+Shift+S'),
        {
          label: '导出',
          submenu: [item('PDF…', 'file.exportPdf', 'Cmd+Shift+E'), item('HTML…', 'file.exportHtml')]
        },
        item('复制为富文本', 'file.copyRich', 'Cmd+Shift+C'),
        { ...item('在访达中显示', 'file.reveal', 'Cmd+Alt+R'), ...(!mac && { label: '在资源管理器中显示' }) },
        separator,
        item('关闭标签页', 'file.closeTab', 'Cmd+W'),
        { label: '关闭窗口', role: 'close', accelerator: 'CmdOrCtrl+Shift+W' },
        ...(mac ? [] : [separator, settings, separator, { label: '退出', role: 'quit' } as const])
      ]
    },
    {
      label: '编辑',
      submenu: [
        item('撤销', 'edit.undo', 'Cmd+Z'),
        item('重做', 'edit.redo', 'Cmd+Shift+Z'),
        separator,
        { label: '剪切', role: 'cut' },
        { label: '拷贝', role: 'copy' },
        { label: '粘贴', role: 'paste' },
        { label: '粘贴为纯文本', role: 'pasteAndMatchStyle' },
        { label: '全选', role: 'selectAll' },
        separator,
        item('查找…', 'edit.find', 'Cmd+F'),
        item('查找与替换…', 'edit.replace', 'Cmd+Alt+F'),
        item('在文件夹中搜索…', 'nav.searchFolder', 'Cmd+Shift+F'),
        ...(mac ? [separator, item('语音输入', 'app.dictate', 'Cmd+Shift+D')] : [])
      ]
    },
    {
      label: '格式',
      submenu: [
        item('粗体', 'format.bold', 'Cmd+B'),
        item('斜体', 'format.italic', 'Cmd+I'),
        item('删除线', 'format.strike', 'Cmd+Shift+X'),
        item('行内代码', 'format.code', 'Cmd+E'),
        item('链接', 'format.link', 'Cmd+K'),
        separator,
        item('正文', 'format.paragraph', 'Cmd+Alt+0'),
        item('一级标题', 'format.h1', 'Cmd+Alt+1'),
        item('二级标题', 'format.h2', 'Cmd+Alt+2'),
        item('三级标题', 'format.h3', 'Cmd+Alt+3'),
        item('四级标题', 'format.h4', 'Cmd+Alt+4'),
        separator,
        item('有序列表', 'format.orderedList', 'Cmd+Shift+7'),
        item('无序列表', 'format.bulletList', 'Cmd+Shift+8'),
        item('任务列表', 'format.taskList', 'Cmd+Shift+9'),
        item('引用', 'format.quote', 'Cmd+Shift+.'),
        separator,
        item('整理表格', 'table.format', 'Cmd+Alt+L')
      ]
    },
    {
      label: '插入',
      submenu: [
        item('图片…', 'insert.image', 'Cmd+Shift+I'),
        item('表格', 'insert.table', 'Cmd+Alt+T'),
        item('画图…', 'insert.diagram', 'Cmd+Alt+G'),
        item('代码块', 'insert.codeBlock', 'Cmd+Alt+C'),
        item('公式', 'insert.math', 'Cmd+Shift+M'),
        item('分隔线', 'insert.hr', 'Cmd+Alt+-')
      ]
    },
    {
      label: '显示',
      submenu: [
        item('编辑', 'view.edit', 'Cmd+1'),
        item('分栏', 'view.split', 'Cmd+2'),
        item('阅读', 'view.read', 'Cmd+3'),
        separator,
        item('切换侧边栏', 'view.toggleSidebar', 'Cmd+\\'),
        item('专注模式', 'view.focusMode', 'Cmd+Shift+Enter'),
        item('打字机模式', 'view.typewriter'),
        item('字数统计', 'view.wordCount', 'Cmd+Alt+W'),
        item('命令面板…', 'nav.commandPalette', 'Cmd+Shift+P'),
        separator,
        item('放大', 'view.zoomIn', 'Cmd+='),
        // Cmd+Shift+= is how "+" is typed on most layouts.
        { ...item('放大', 'view.zoomIn', 'Cmd+Plus'), visible: false, acceleratorWorksWhenHidden: true },
        item('缩小', 'view.zoomOut', 'Cmd+-'),
        item('实际大小', 'view.zoomReset', 'Cmd+0'),
        separator,
        { label: '全屏幕', role: 'togglefullscreen' },
        ...(app.isPackaged
          ? []
          : [
              separator,
              { label: '重新载入', role: 'reload' } as const,
              { label: '开发者工具', role: 'toggleDevTools' } as const
            ])
      ]
    },
    {
      label: '窗口',
      role: 'window',
      submenu: [
        { label: '最小化', role: 'minimize' },
        ...(mac ? [{ label: '缩放', role: 'zoom' } as const] : []),
        separator,
        item('下一个标签页', 'nav.nextTab', 'Ctrl+Tab'),
        item('上一个标签页', 'nav.prevTab', 'Ctrl+Shift+Tab'),
        ...(mac ? [separator, { label: '前置全部窗口', role: 'front' } as const] : [])
      ]
    },
    {
      label: '帮助',
      role: 'help',
      submenu: [item('键盘快捷键', 'app.shortcuts', 'Cmd+/'), ...(mac ? [] : [separator, about])]
    }
  ]
}
