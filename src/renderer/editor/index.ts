import { history, isolateHistory, redo, undo } from '@codemirror/commands'
import { indentUnit } from '@codemirror/language'
import { type SearchQuery, closeSearchPanel, getSearchQuery } from '@codemirror/search'
import { Annotation, Compartment, EditorState, type Extension, type Transaction, type TransactionSpec } from '@codemirror/state'
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLineGutter,
  lineNumbers,
  placeholder
} from '@codemirror/view'
import { language, t } from '@shared/i18n'
import type { EditorCommand } from '@shared/types'
import { setHeading, toggleQuote } from './blocks'
import { blockStyles } from './decorations'
import { diffText } from './diff'
import './editor.css'
import { beginImages, droppedImages, finishImages, imageMarkdown, pastedImages, pendingImages } from './images'
import { toggleInline } from './inline'
import { insertLink, insertMath, insertRule, insertTable, toggleCodeBlock } from './insert'
import { editorKeys } from './keys'
import { markdownExtension } from './language'
import { TAB_SIZE } from './lines'
import { followLinks, pasteLink } from './links'
import { toggleList } from './lists'
import { applyLayout, measureFonts } from './layout'
import { EditorScroll } from './scroll'
import { openSearch, searchPhrases, searchSupport } from './searchPanel'
import { flashLine, marginClicks, selectionSupport } from './selection'
import { formatTableAt } from './table'
import type { CreateEditor, EditorHandle, EditorSettings } from './types'
import { typewriterScroll } from './typewriter'
import { typingAids } from './typing'

const silent = Annotation.define<boolean>()

type Format = (state: EditorState) => TransactionSpec | null

const FORMATS: Partial<Record<EditorCommand, Format>> = {
  'format.bold': (s) => toggleInline(s, 'bold'),
  'format.italic': (s) => toggleInline(s, 'italic'),
  'format.strike': (s) => toggleInline(s, 'strike'),
  'format.code': (s) =>
    s.doc.lineAt(s.selection.main.from).number === s.doc.lineAt(s.selection.main.to).number
      ? toggleInline(s, 'code')
      : toggleCodeBlock(s),
  'format.link': (s) => insertLink(s, false),
  'format.h1': (s) => setHeading(s, 1),
  'format.h2': (s) => setHeading(s, 2),
  'format.h3': (s) => setHeading(s, 3),
  'format.h4': (s) => setHeading(s, 4),
  'format.paragraph': (s) => setHeading(s, 0),
  'format.bulletList': (s) => toggleList(s, 'bullet'),
  'format.orderedList': (s) => toggleList(s, 'ordered'),
  'format.taskList': (s) => toggleList(s, 'task'),
  'format.quote': toggleQuote,
  'insert.codeBlock': toggleCodeBlock,
  'insert.table': insertTable,
  'insert.image': (s) => insertLink(s, true),
  'insert.hr': insertRule,
  'insert.math': insertMath,
  'table.format': formatTableAt
}

const FLASH_MS = 1400

interface Doc {
  /** Up to date only while the doc is in the background; the view holds the active one. */
  state: EditorState
  /** Scroll position as a fractional line, also only for background docs */
  topLine: number
}

export const createEditor: CreateEditor = (parent, initialSettings, callbacks): EditorHandle => {
  let settings: EditorSettings = initialSettings
  let shownLanguage = language()
  let isDark = false
  let activeId: string | null = null
  let lastQuery: SearchQuery | null = null
  let nextImageId = 1
  let flashTimer: ReturnType<typeof setTimeout> | undefined
  const docs = new Map<string, Doc>()

  const settingsSlot = new Compartment()
  const settingsExtension = (): Extension => [
    settings.lineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : [],
    settings.typewriter ? typewriterScroll : [],
    EditorView.contentAttributes.of({ spellcheck: String(settings.spellcheck), 'aria-label': t('pane.editor') }),
    placeholder(t('editor.placeholder')),
    searchPhrases(),
    EditorView.theme({}, { dark: isDark })
  ]

  const reportCursor = (state: EditorState): void => {
    const { main } = state.selection
    const line = state.doc.lineAt(main.head)
    callbacks.onCursor({
      line: line.number,
      column: main.head - line.from + 1,
      offset: main.head,
      selectedText: state.sliceDoc(main.from, main.to)
    })
  }

  const pasteOrDrop = EditorView.domEventHandlers({
    paste(event, view) {
      const data = event.clipboardData
      if (!data || view.state.readOnly) return false
      const images = pastedImages(data)
      if (images.length) {
        const { from, to } = view.state.selection.main
        insertImages(images, from, to)
        return true
      }
      const link = pasteLink(view.state, data.getData('text/plain'))
      if (link) view.dispatch(link)
      return link !== null
    },
    drop(event, view) {
      const data = event.dataTransfer
      if (!data?.files.length) return false
      const images = view.state.readOnly ? [] : droppedImages(data)
      if (images.length) {
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false)
        // The app shell opens files that reach it.
        event.stopPropagation()
        insertImages(images, pos, pos)
      }
      // Also for other files: CodeMirror would insert their contents.
      return true
    }
  })

  const extensions: Extension = [
    // Contents are normalised by the app; anything else must survive unchanged.
    EditorState.lineSeparator.of('\n'),
    EditorView.clipboardInputFilter.of((text) => text.replace(/\r\n?/g, '\n')),
    EditorState.allowMultipleSelections.of(true),
    EditorState.tabSize.of(TAB_SIZE),
    indentUnit.of('  '),
    history(),
    drawSelection(),
    dropCursor(),
    EditorView.lineWrapping,
    EditorView.editorAttributes.of({ class: 'md-editor' }),
    EditorView.contentAttributes.of({ autocorrect: 'off', autocapitalize: 'off' }),
    pasteOrDrop,
    followLinks((href) => callbacks.onOpenLink(href)),
    selectionSupport,
    typingAids,
    editorKeys,
    markdownExtension,
    blockStyles,
    pendingImages,
    searchSupport,
    EditorView.updateListener.of((update) => {
      if (activeId === null) return
      const isSilent = update.transactions.some((tr) => tr.annotation(silent))
      if (update.docChanged && !isSilent) callbacks.onChange(activeId, update.state.doc.toString())
      if (update.docChanged || update.selectionSet) reportCursor(update.state)
    })
  ]

  const createState = (content: string, cursor = 0): EditorState =>
    EditorState.create({
      doc: content,
      selection: { anchor: Math.min(Math.max(0, cursor), content.length) },
      extensions: [extensions, settingsSlot.of(settingsExtension())]
    })
  const emptyState = (): EditorState =>
    EditorState.create({ extensions: [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.editorAttributes.of({ class: 'md-editor' })] })

  const view = new EditorView({ parent, state: emptyState() })
  const scroll = new EditorScroll(view, (line) => {
    if (activeId !== null) callbacks.onScroll(line)
  })
  const removeMarginClicks = marginClicks(view)
  measureFonts(view.dom)
  applyLayout(view.dom, settings)

  const stateOf = (id: string): EditorState | null => (id === activeId ? view.state : (docs.get(id)?.state ?? null))

  /** Changes any open doc, whether it is shown or not. */
  const update = (id: string, create: (state: EditorState) => TransactionSpec | null): void => {
    const state = stateOf(id)
    const spec = state && create(state)
    if (!spec) return
    if (id === activeId) {
      view.dispatch(spec)
      return
    }
    const doc = docs.get(id)!
    const tr: Transaction = state.update(spec)
    doc.state = tr.state
    if (!tr.docChanged) return
    const lineNumber = Math.min(state.doc.lines, Math.floor(doc.topLine) + 1)
    const lineStart = tr.changes.mapPos(state.doc.line(lineNumber).from)
    doc.topLine = tr.state.doc.lineAt(lineStart).number - 1 + (doc.topLine % 1)
    if (!tr.annotation(silent)) callbacks.onChange(id, tr.state.doc.toString())
  }

  function insertImages(files: File[], from: number, to: number): void {
    if (activeId === null) return
    const id = activeId
    const pendingId = nextImageId++
    view.dispatch(beginImages(view.state, pendingId, from, to))
    const saved = files.map(async (file) => {
      try {
        const path = await callbacks.onImage(file)
        return path === null ? null : imageMarkdown(file.name, path)
      } catch {
        // The app reports failures; here the placeholder just has to go away.
        return null
      }
    })
    void Promise.all(saved).then((results) => {
      const markdown = results.filter((r) => r !== null).join('\n')
      update(id, (state) => finishImages(state, pendingId, markdown))
    })
  }

  const isPanelField = (el: Element | null): boolean => el instanceof HTMLInputElement && view.dom.contains(el)

  const runHistory = (command: typeof undo, name: 'undo' | 'redo'): void => {
    // The menu owns Cmd+Z, also while typing in the search panel.
    if (isPanelField(document.activeElement)) document.execCommand(name)
    else command(view)
  }

  const storeActive = (): void => {
    if (activeId === null) return
    const doc = docs.get(activeId)
    if (!doc) return
    doc.topLine = scroll.getTopLine()
    doc.state = view.state
    const query = getSearchQuery(view.state)
    if (query.search) lastQuery = query
  }

  const show = (id: string | null): void => {
    const hadFocus = view.hasFocus
    clearTimeout(flashTimer)
    scroll.noteProgrammatic()
    activeId = id
    const doc = id === null ? undefined : docs.get(id)
    if (!doc) {
      view.setState(emptyState())
      return
    }
    const effects = [settingsSlot.reconfigure(settingsExtension()), flashLine.of(null)]
    view.setState(doc.state.update({ effects }).state)
    scroll.scrollToLine(doc.topLine)
    if (hadFocus) view.focus()
    reportCursor(view.state)
  }

  /** Changes the layout without moving the text that is being read. */
  const keepingPosition = (change: () => void): void => {
    const line = scroll.getTopLine()
    change()
    view.requestMeasure()
    scroll.scrollToLine(line)
  }

  return {
    openDoc(id, content, cursor) {
      docs.set(id, { state: createState(content, cursor), topLine: 0 })
      if (id === activeId) show(id)
    },
    closeDoc(id) {
      docs.delete(id)
      if (id === activeId) show(null)
    },
    switchTo(id) {
      if (id === activeId) return
      storeActive()
      show(id !== null && docs.has(id) ? id : null)
    },
    getContent: (id) => stateOf(id)?.doc.toString() ?? '',
    getCursor: (id) => stateOf(id)?.selection.main.head ?? 0,
    replaceContent(id, content, opts) {
      if (id === activeId) scroll.noteProgrammatic()
      update(id, (state) => {
        const changes = diffText(state.doc.toString(), content)
        if (!changes.length) return null
        return {
          changes,
          annotations: [isolateHistory.of('full'), silent.of(opts?.silent ?? false)],
          userEvent: 'input.replace'
        }
      })
    },
    insertText(id, text) {
      if (!text) return
      // Dictating is the user's doing, so the preview may follow.
      if (id === activeId) scroll.noteUserInput()
      update(id, (state) => {
        const { from, to } = state.selection.main
        const insert = text.replace(/\r\n?/g, '\n')
        return {
          changes: { from, to, insert },
          selection: { anchor: from + insert.length },
          scrollIntoView: true,
          annotations: isolateHistory.of('full'),
          userEvent: 'input.dictation'
        }
      })
    },
    exec(cmd) {
      if (activeId === null) return
      scroll.noteUserInput()
      if (cmd === 'edit.undo') runHistory(undo, 'undo')
      else if (cmd === 'edit.redo') runHistory(redo, 'redo')
      else if (cmd === 'edit.find' || cmd === 'edit.replace') openSearch(view, cmd === 'edit.replace', lastQuery)
      else {
        const spec = FORMATS[cmd]?.(view.state)
        if (spec) view.dispatch(spec)
        view.focus()
      }
    },
    scrollToLine: (line) => scroll.scrollToLine(line),
    getTopLine: () => scroll.getTopLine(),
    revealLine(line, range) {
      if (activeId === null) return
      const { doc } = view.state
      const target = doc.line(Math.min(doc.lines, Math.max(1, line + 1)))
      const at = (offset: number): number => Math.min(target.to, target.from + Math.max(0, offset))
      scroll.noteProgrammatic()
      view.dispatch({
        selection: range ? { anchor: at(range.start), head: at(range.end) } : { anchor: target.from },
        effects: [flashLine.of(target.from), EditorView.scrollIntoView(at(range?.start ?? 0), { y: 'center' })]
      })
      view.focus()
      clearTimeout(flashTimer)
      flashTimer = setTimeout(() => view.dispatch({ effects: flashLine.of(null) }), FLASH_MS)
    },
    updateSettings(next) {
      settings = next
      if (shownLanguage !== language()) {
        shownLanguage = language()
        // It keeps the texts it was built with; opening it again builds a new one.
        closeSearchPanel(view)
      }
      keepingPosition(() => {
        applyLayout(view.dom, settings)
        if (activeId !== null) view.dispatch({ effects: settingsSlot.reconfigure(settingsExtension()) })
      })
    },
    setDark(dark) {
      isDark = dark
      if (activeId !== null) view.dispatch({ effects: settingsSlot.reconfigure(settingsExtension()) })
    },
    focus: () => view.focus(),
    refresh() {
      measureFonts(view.dom)
      view.requestMeasure()
      scroll.restoreIfHidden()
    },
    destroy() {
      clearTimeout(flashTimer)
      removeMarginClicks()
      scroll.destroy()
      view.destroy()
      docs.clear()
      activeId = null
    }
  }
}
