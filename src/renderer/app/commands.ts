import type { AppCommand } from '@shared/types'
import { isMac, keyLabel, REVEAL } from './keyLabel'

export interface CommandInfo {
  id: AppCommand
  label: string
  /** in macOS notation; show it with keyLabel() */
  keys?: string
  group: string
}

const group = (name: string, items: [AppCommand, string, string?][]): CommandInfo[] =>
  items.map(([id, label, keys]) => ({ id, label, keys, group: name }))

/** Labels and shortcuts for the palette, tooltips and the shortcut sheet. Keep in step with src/main/menu.ts. */
export const COMMANDS: CommandInfo[] = [
  ...group('文件', [
    ['file.new', '新建文档', '⌘N'],
    ['file.open', '打开文件…', '⌘O'],
    ['file.openFolder', '打开文件夹…', '⇧⌘O'],
    ['file.save', '保存', '⌘S'],
    ['file.saveAs', '另存为…', '⇧⌘S'],
    ['file.closeTab', '关闭标签页', '⌘W'],
    ['file.exportPdf', '导出 PDF…', '⇧⌘E'],
    ['file.exportHtml', '导出 HTML…'],
    ['file.copyRich', '复制为富文本', '⇧⌘C'],
    ['file.reveal', REVEAL, '⌥⌘R']
  ]),
  ...group('导航', [
    ['nav.quickOpen', '快速打开', '⌘P'],
    ['nav.commandPalette', '命令面板', '⇧⌘P'],
    ['nav.searchFolder', '在文件夹中搜索', '⇧⌘F'],
    ['nav.nextTab', '下一个标签页', '⌃⇥'],
    ['nav.prevTab', '上一个标签页', '⌃⇧⇥']
  ]),
  ...group('视图', [
    ['view.edit', '编辑模式', '⌘1'],
    ['view.split', '分栏模式', '⌘2'],
    ['view.read', '阅读模式', '⌘3'],
    ['view.toggleSidebar', '显示/隐藏侧边栏', '⌘\\'],
    ['view.focusMode', '专注模式', '⇧⌘↩'],
    ['view.typewriter', '打字机模式'],
    ['view.wordCount', '字数统计', '⌥⌘W'],
    ['view.zoomIn', '放大文字', '⌘='],
    ['view.zoomOut', '缩小文字', '⌘-'],
    ['view.zoomReset', '恢复默认字号', '⌘0']
  ]),
  ...group('编辑', [
    ['edit.undo', '撤销', '⌘Z'],
    ['edit.redo', '重做', '⇧⌘Z'],
    ['edit.find', '查找', '⌘F'],
    ['edit.replace', '替换', '⌥⌘F'],
    // Built on Apple's speech recogniser.
    ...(isMac ? [['app.dictate', '语音输入', '⇧⌘D'] as [AppCommand, string, string]] : [])
  ]),
  ...group('格式', [
    ['format.bold', '粗体', '⌘B'],
    ['format.italic', '斜体', '⌘I'],
    ['format.strike', '删除线', '⇧⌘X'],
    ['format.code', '行内代码', '⌘E'],
    ['format.link', '链接', '⌘K'],
    ['format.h1', '一级标题', '⌥⌘1'],
    ['format.h2', '二级标题', '⌥⌘2'],
    ['format.h3', '三级标题', '⌥⌘3'],
    ['format.h4', '四级标题', '⌥⌘4'],
    ['format.paragraph', '正文', '⌥⌘0'],
    ['format.orderedList', '有序列表', '⇧⌘7'],
    ['format.bulletList', '无序列表', '⇧⌘8'],
    ['format.taskList', '任务列表', '⇧⌘9'],
    ['format.quote', '引用', '⇧⌘.']
  ]),
  ...group('插入', [
    ['insert.codeBlock', '代码块', '⌥⌘C'],
    ['insert.table', '表格', '⌥⌘T'],
    ['insert.diagram', '画图（流程图）…', '⌥⌘G'],
    ['insert.image', '图片', '⇧⌘I'],
    ['insert.math', '公式', '⇧⌘M'],
    ['insert.hr', '分隔线', '⌥⌘-'],
    ['table.format', '对齐当前表格', '⌥⌘L']
  ]),
  ...group('应用', [
    ['app.settings', '设置…', '⌘,'],
    ['app.shortcuts', '键盘快捷键', '⌘/']
  ])
]

const byId = new Map(COMMANDS.map((c) => [c.id, c]))

export function tooltip(id: AppCommand): string {
  const c = byId.get(id)
  if (!c) return id
  return c.keys ? `${c.label}  ${keyLabel(c.keys)}` : c.label
}
