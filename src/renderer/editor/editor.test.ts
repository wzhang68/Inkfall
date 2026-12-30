// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { createEditor } from './index'
import type { EditorHandle, EditorSettings } from './types'

const settings: EditorSettings = { editorFontSize: 15, contentWidth: 820, lineNumbers: false, typewriter: false, spellcheck: false }

const callbacks = {
  onChange: vi.fn(),
  onCursor: vi.fn(),
  onScroll: vi.fn(),
  onImage: vi.fn<(file: File) => Promise<string | null>>(),
  onOpenLink: vi.fn()
}
let editor: EditorHandle
let view: EditorView

beforeEach(() => {
  vi.resetAllMocks()
  // jsdom has no layout
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  editor = createEditor(document.body, settings, callbacks)
  view = EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!
})
afterEach(() => editor.destroy())

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
const select = (anchor: number, head = anchor): void => view.dispatch({ selection: { anchor, head } })
const type = (text: string): void => view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.type' })

function send(type: 'paste' | 'drop', data: { text?: string; html?: string; files?: File[] }): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const transfer = {
    files: data.files ?? [],
    getData: (t: string) => (t === 'text/plain' ? data.text : t === 'text/html' ? data.html : undefined) ?? ''
  }
  Object.assign(event, type === 'paste' ? { clipboardData: transfer } : { dataTransfer: transfer, clientX: 0, clientY: 0 })
  view.contentDOM.dispatchEvent(event)
  return event
}
const png = (name: string): File => new File(['x'], name, { type: 'image/png' })

describe('documents', () => {
  it('keeps text, cursor and undo history per document', () => {
    editor.openDoc('a', 'first', 5)
    editor.openDoc('b', 'second')
    editor.switchTo('a')
    type('!')
    editor.switchTo('b')
    type('?')
    expect(editor.getContent('a')).toBe('first!')
    expect(editor.getCursor('a')).toBe(6)
    editor.switchTo('a')
    editor.exec('edit.undo')
    expect(editor.getContent('a')).toBe('first')
    expect(editor.getContent('b')).toBe('?second')
    editor.exec('edit.redo')
    expect(editor.getContent('a')).toBe('first!')
  })

  it('does not report opening and switching as changes', () => {
    editor.openDoc('a', 'x')
    editor.switchTo('a')
    editor.switchTo(null)
    expect(callbacks.onChange).not.toHaveBeenCalled()
    expect(view.state.readOnly).toBe(true)
    editor.exec('format.bold')
    expect(callbacks.onChange).not.toHaveBeenCalled()
  })

  it('returns unusual contents unchanged', () => {
    const text = 'a\rb\u2028c\n\n'
    editor.openDoc('a', text)
    expect(editor.getContent('a')).toBe(text)
  })

  it('applies settings to background documents when they are shown', () => {
    editor.openDoc('a', 'x')
    editor.openDoc('b', 'y')
    editor.switchTo('a')
    editor.switchTo('b')
    editor.updateSettings({ ...settings, lineNumbers: true, spellcheck: true })
    editor.setDark(true)
    editor.switchTo('a')
    expect(view.dom.querySelector('.cm-lineNumbers')).not.toBeNull()
    expect(view.contentDOM.getAttribute('spellcheck')).toBe('true')
    expect(view.state.facet(EditorView.darkTheme)).toBe(true)
  })
})

describe('replaceContent', () => {
  it('keeps the cursor and honours silent', () => {
    editor.openDoc('a', '- [ ] one\ntwo\n- [ ] three', 12)
    editor.switchTo('a')
    editor.replaceContent('a', '- [x] one\ntwo\n- [x] three', { silent: true })
    expect(callbacks.onChange).not.toHaveBeenCalled()
    expect(editor.getCursor('a')).toBe(12)
    editor.replaceContent('a', 'new\n- [x] one\ntwo\n- [x] three')
    expect(callbacks.onChange).toHaveBeenLastCalledWith('a', 'new\n- [x] one\ntwo\n- [x] three')
    expect(editor.getCursor('a')).toBe(16)
    editor.exec('edit.undo')
    expect(editor.getContent('a')).toBe('- [x] one\ntwo\n- [x] three')
  })

  it('works for background documents', () => {
    editor.openDoc('a', 'one')
    editor.openDoc('b', 'x')
    editor.switchTo('b')
    editor.replaceContent('a', 'one two')
    expect(editor.getContent('a')).toBe('one two')
    expect(callbacks.onChange).toHaveBeenCalledWith('a', 'one two')
  })
})

describe('insertText', () => {
  it('replaces the selection as a single undo step', () => {
    editor.openDoc('a', 'say word now')
    editor.switchTo('a')
    select(4, 8)
    editor.insertText('a', '你好\r\n世界')
    expect(editor.getContent('a')).toBe('say 你好\n世界 now')
    expect(editor.getCursor('a')).toBe(9)
    expect(callbacks.onChange).toHaveBeenLastCalledWith('a', 'say 你好\n世界 now')
    editor.insertText('a', '一')
    type('x')
    editor.exec('edit.undo')
    expect(editor.getContent('a')).toBe('say 你好\n世界一 now')
    editor.exec('edit.undo')
    expect(editor.getContent('a')).toBe('say 你好\n世界 now')
    editor.exec('edit.undo')
    expect(editor.getContent('a')).toBe('say word now')
  })

  it('inserts into background documents and reports their id', () => {
    editor.openDoc('a', '- item', 6)
    editor.openDoc('b', 'x')
    editor.switchTo('b')
    editor.insertText('a', ' one\ntwo')
    editor.insertText('missing', 'x')
    expect(callbacks.onChange.mock.calls).toEqual([['a', '- item one\ntwo']])
    expect(editor.getCursor('a')).toBe(14)
    expect(view.state.doc.toString()).toBe('x')
    editor.switchTo('a')
    editor.exec('edit.undo')
    expect(editor.getContent('a')).toBe('- item')
  })
})

describe('images', () => {
  const deferred = (): { resolve: (path: string | null) => void } => {
    const handle = { resolve: (_: string | null): void => {} }
    callbacks.onImage.mockImplementationOnce(() => new Promise((resolve) => (handle.resolve = resolve)))
    return handle
  }

  it('follows edits and tab switches while the file is being saved', async () => {
    const image = deferred()
    editor.openDoc('a', 'before after', 7)
    editor.openDoc('b', 'other')
    editor.switchTo('a')
    send('paste', { files: [png('shot.png')] })
    view.dispatch({ changes: { from: 0, insert: '>> ' } })
    editor.switchTo('b')
    editor.replaceContent('a', '# T\n>> before after')
    image.resolve('assets/shot.png')
    await settle()
    expect(editor.getContent('a')).toBe('# T\n>> before ![shot](assets/shot.png)after')
    expect(editor.getContent('b')).toBe('other')
    expect(callbacks.onChange).toHaveBeenLastCalledWith('a', '# T\n>> before ![shot](assets/shot.png)after')
  })

  it('goes before text typed at the same spot, in the order of pasting', async () => {
    const [first, second] = [deferred(), deferred()]
    editor.openDoc('a', '')
    editor.switchTo('a')
    send('paste', { files: [png('1.png')] })
    send('paste', { files: [png('2.png')] })
    type('text')
    second.resolve('2.png')
    await settle()
    first.resolve('1.png')
    await settle()
    expect(editor.getContent('a')).toBe('![1](1.png)![2](2.png)text')
    expect(editor.getCursor('a')).toBe(editor.getContent('a').length)
  })

  it('removes the placeholder when nothing is to be inserted', async () => {
    callbacks.onImage.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('disk full'))
    editor.openDoc('a', 'x')
    editor.switchTo('a')
    send('paste', { files: [png('1.png')] })
    send('paste', { files: [png('2.png')] })
    expect(view.dom.querySelectorAll('.md-image-pending')).toHaveLength(2)
    await settle()
    expect(view.dom.querySelector('.md-image-pending')).toBeNull()
    expect(editor.getContent('a')).toBe('x')
    expect(callbacks.onChange).not.toHaveBeenCalled()
  })

  it('ignores images of documents that were closed or reopened', async () => {
    const image = deferred()
    editor.openDoc('a', 'x')
    editor.switchTo('a')
    send('paste', { files: [png('1.png')] })
    editor.closeDoc('a')
    editor.openDoc('a', 'new')
    image.resolve('1.png')
    await settle()
    expect(editor.getContent('a')).toBe('new')
  })

  it.each<[string, { text?: string; html?: string }, boolean]>([
    ['text wins over its picture', { text: 'cell 1\tcell 2', html: '<table></table>' }, false],
    ['file names from Finder do not count', { text: 'a.png' }, true],
    ['copied browser image', { text: 'https://x.y/a', html: '<meta><img src="https://x.y/a">' }, true],
    ['no text', {}, true]
  ])('paste: %s', async (_name, data, usesImage) => {
    callbacks.onImage.mockResolvedValue('p.png')
    editor.openDoc('a', '')
    editor.switchTo('a')
    send('paste', { ...data, files: [png('a.png')] })
    await settle()
    expect(callbacks.onImage).toHaveBeenCalledTimes(usesImage ? 1 : 0)
    expect(editor.getContent('a')).toBe(usesImage ? '![a](p.png)' : data.text)
  })

  it('leaves other dropped files to the app shell', () => {
    const shell = vi.fn()
    document.body.addEventListener('drop', shell)
    editor.openDoc('a', 'x')
    editor.switchTo('a')
    callbacks.onImage.mockResolvedValue(null)
    const markdown = new File(['# hi'], 'b.md', { type: 'text/markdown' })
    send('drop', { files: [markdown] })
    send('drop', { files: [markdown, png('a.png')] })
    expect(shell).toHaveBeenCalledTimes(2)
    expect(callbacks.onImage).not.toHaveBeenCalled()
    vi.spyOn(view, 'posAtCoords').mockReturnValue(0)
    send('drop', { files: [png('a.png')] })
    expect(shell).toHaveBeenCalledTimes(2)
    expect(callbacks.onImage).toHaveBeenCalledTimes(1)
    document.body.removeEventListener('drop', shell)
  })
})

describe('find panel', () => {
  it('counts matches, moves with Enter and carries the query to other documents', () => {
    editor.openDoc('a', '中文 test Test 中文')
    editor.openDoc('b', 'test')
    editor.switchTo('a')
    editor.exec('edit.find')
    const input = view.dom.querySelector<HTMLInputElement>('.md-find input')!
    const count = (): string => view.dom.querySelector('.md-find-count')!.textContent
    input.value = 'test'
    input.dispatchEvent(new InputEvent('input'))
    expect(count()).toBe('1/2')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }))
    expect(count()).toBe('2/2')
    view.dom.querySelector<HTMLButtonElement>('.md-find-toggle')!.click()
    expect(count()).toBe('1/1')
    input.value = 'zzz'
    input.dispatchEvent(new InputEvent('input', { isComposing: true }))
    expect(count()).toBe('1/1')
    input.dispatchEvent(new CompositionEvent('compositionend'))
    expect(count()).toBe('无结果')
    expect(view.dom.querySelector('.md-find-open')).toBeNull()
    editor.exec('edit.replace')
    expect(view.dom.querySelector('.md-find-open')).not.toBeNull()
    editor.switchTo('b')
    editor.exec('edit.find')
    expect(view.dom.querySelector<HTMLInputElement>('.md-find input')!.value).toBe('zzz')
  })
})
