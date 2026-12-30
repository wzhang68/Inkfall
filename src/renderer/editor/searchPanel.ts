import { t } from '@shared/i18n'
import { keyLabel } from '../app/keyLabel'
import {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  searchPanelOpen,
  setSearchQuery
} from '@codemirror/search'
import { EditorState, type Extension, StateEffect, type Text } from '@codemirror/state'
import { EditorView, type Panel, type ViewUpdate, runScopeHandlers } from '@codemirror/view'

const showReplace = StateEffect.define<boolean>()

const MAX_MATCHES = 9999
const SYNC_LIMIT = 200_000
const RECOUNT_DELAY_MS = 150

const icon = (path: string): string =>
  `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
const ICONS = {
  chevron: icon('<path d="M6 4l4 4-4 4"/>'),
  up: icon('<path d="M4 10l4-4 4 4"/>'),
  down: icon('<path d="M4 6l4 4 4-4"/>'),
  close: icon('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>')
}

function button(className: string, label: string, html: string, onClick: () => void): HTMLButtonElement {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = className
  el.title = label
  el.setAttribute('aria-label', label)
  el.innerHTML = html
  el.addEventListener('click', onClick)
  return el
}

function field(label: string): HTMLInputElement {
  const el = document.createElement('input')
  el.type = 'text'
  el.placeholder = label
  el.setAttribute('aria-label', label)
  el.spellcheck = false
  el.autocomplete = 'off'
  return el
}

function row(className: string, ...children: HTMLElement[]): HTMLElement {
  const el = document.createElement('div')
  el.className = className
  el.append(...children)
  return el
}

type Toggle = 'caseSensitive' | 'wholeWord' | 'regexp'

class SearchPanel implements Panel {
  readonly top = true
  readonly dom: HTMLElement
  private readonly searchField = field(t('find.find'))
  private readonly replaceField = field(t('find.replaceWith'))
  private readonly count = document.createElement('span')
  private readonly expand: HTMLButtonElement
  private readonly toggles: Record<Toggle, HTMLButtonElement>
  private query: SearchQuery
  private replaceVisible = false
  /** Start offsets of all matches in `countedDoc` */
  private matches: number[] = []
  private countedDoc: Text | null = null
  private recountTimer: ReturnType<typeof setTimeout> | undefined
  /** Typing in the field searches onwards from here, not from the match of a shorter query. */
  private origin: number

  constructor(private readonly view: EditorView) {
    this.query = getSearchQuery(view.state)
    this.origin = view.state.selection.main.from
    this.searchField.setAttribute('main-field', 'true')
    this.count.className = 'md-find-count'
    this.count.setAttribute('aria-live', 'polite')
    this.toggles = {
      caseSensitive: this.toggle('caseSensitive', t('find.case'), 'Aa'),
      wholeWord: this.toggle('wholeWord', t('find.word'), '<u>ab</u>'),
      regexp: this.toggle('regexp', t('find.regexp'), '.*')
    }
    this.expand = button('md-find-icon md-find-expand', t('find.showReplace'), ICONS.chevron, () => this.setReplaceVisible(!this.replaceVisible))

    this.dom = row(
      'md-find',
      this.expand,
      row(
        'md-find-rows',
        row(
          'md-find-row',
          row('md-find-field', this.searchField, this.count, this.toggles.caseSensitive, this.toggles.wholeWord, this.toggles.regexp),
          button('md-find-icon', `${t('find.previous')} (${keyLabel('⇧↩')})`, ICONS.up, () => findPrevious(view)),
          button('md-find-icon', `${t('find.next')} (${keyLabel('↩')})`, ICONS.down, () => findNext(view)),
          button('md-find-icon', `${t('common.close')} (Esc)`, ICONS.close, () => closeSearchPanel(view))
        ),
        row(
          'md-find-row md-find-replace',
          row('md-find-field', this.replaceField),
          button('md-find-button', `${t('find.replaceOne')} (${keyLabel('↩')})`, t('find.replace'), () => replaceNext(view)),
          button('md-find-button', t('find.replaceAll'), t('find.replaceAll'), () => replaceAll(view))
        )
      )
    )
    for (const input of [this.searchField, this.replaceField]) {
      input.addEventListener('input', (event) => {
        // Pinyin that is still being composed is not a query.
        if (!(event as InputEvent).isComposing) this.commit(input === this.searchField)
      })
      input.addEventListener('compositionend', () => this.commit(input === this.searchField))
    }
    this.dom.addEventListener('keydown', this.handleKey)
    this.showQuery()
    this.setReplaceVisible(false)
    this.recount()
  }

  private toggle(name: Toggle, label: string, html: string): HTMLButtonElement {
    return button('md-find-toggle', label, html, () => {
      const active = this.toggles[name].getAttribute('aria-pressed') !== 'true'
      this.toggles[name].setAttribute('aria-pressed', String(active))
      this.commit(true)
      this.searchField.focus()
    })
  }

  private handleKey = (event: KeyboardEvent): void => {
    if (event.isComposing || event.keyCode === 229) return
    if (runScopeHandlers(this.view, event, 'search-panel')) {
      event.preventDefault()
    } else if (event.key === 'Enter' && event.target === this.searchField) {
      event.preventDefault()
      if (event.shiftKey) findPrevious(this.view)
      else findNext(this.view)
    } else if (event.key === 'Enter' && event.target === this.replaceField) {
      event.preventDefault()
      replaceNext(this.view)
    }
  }

  private commit(jump: boolean): void {
    const pressed = (name: Toggle): boolean => this.toggles[name].getAttribute('aria-pressed') === 'true'
    const query = new SearchQuery({
      search: this.searchField.value,
      replace: this.replaceField.value,
      caseSensitive: pressed('caseSensitive'),
      wholeWord: pressed('wholeWord'),
      regexp: pressed('regexp'),
      literal: !pressed('regexp')
    })
    if (query.eq(this.query)) return
    this.query = query
    const effects: StateEffect<unknown>[] = [setSearchQuery.of(query)]
    const match = jump && query.valid ? this.firstMatch(query) : null
    if (match) effects.push(EditorView.scrollIntoView(match.from, { y: 'center' }))
    this.view.dispatch({
      effects,
      selection: match ? { anchor: match.from, head: match.to } : undefined,
      userEvent: 'select.search'
    })
  }

  private firstMatch(query: SearchQuery): { from: number; to: number } | null {
    const { state } = this.view
    const origin = Math.min(this.origin, state.doc.length)
    const next = query.getCursor(state, origin).next()
    if (!next.done) return next.value
    const wrapped = query.getCursor(state).next()
    return wrapped.done ? null : wrapped.value
  }

  mount(): void {
    this.searchField.select()
  }

  update(update: ViewUpdate): void {
    let queryChanged = false
    for (const tr of update.transactions) {
      for (const effect of tr.effects) {
        if (effect.is(setSearchQuery)) {
          this.query = effect.value
          this.showQuery()
          queryChanged = true
        } else if (effect.is(showReplace)) {
          this.setReplaceVisible(effect.value)
        }
      }
      if (tr.selection && !tr.isUserEvent('select.search')) this.origin = tr.newSelection.main.from
    }
    if (queryChanged) this.recount()
    else if (update.docChanged) this.scheduleRecount()
    else if (update.selectionSet) this.showCount()
  }

  destroy(): void {
    clearTimeout(this.recountTimer)
  }

  private showQuery(): void {
    const { query } = this
    if (this.searchField.value !== query.search) this.searchField.value = query.search
    if (this.replaceField.value !== query.replace) this.replaceField.value = query.replace
    for (const name of ['caseSensitive', 'wholeWord', 'regexp'] as const) {
      this.toggles[name].setAttribute('aria-pressed', String(query[name]))
    }
  }

  private setReplaceVisible(visible: boolean): void {
    this.replaceVisible = visible
    this.dom.classList.toggle('md-find-open', visible)
    this.expand.setAttribute('aria-expanded', String(visible))
    this.expand.title = t(visible ? 'find.hideReplace' : 'find.showReplace')
  }

  private scheduleRecount(): void {
    clearTimeout(this.recountTimer)
    if (this.view.state.doc.length < SYNC_LIMIT) this.recount()
    else this.recountTimer = setTimeout(() => this.recount(), RECOUNT_DELAY_MS)
  }

  private recount(): void {
    clearTimeout(this.recountTimer)
    const { state } = this.view
    this.matches = []
    this.countedDoc = state.doc
    if (this.query.valid) {
      const cursor = this.query.getCursor(state)
      for (let m = cursor.next(); !m.done && this.matches.length < MAX_MATCHES; m = cursor.next()) this.matches.push(m.value.from)
    }
    this.showCount()
  }

  private showCount(): void {
    const { search, valid } = this.query
    const total = this.matches.length
    let text = ''
    if (search && !valid) {
      text = t('find.badRegexp')
    } else if (search && !total) {
      text = t('find.none')
    } else if (search && this.countedDoc === this.view.state.doc) {
      const { main } = this.view.state.selection
      const index = main.empty ? -1 : this.matches.indexOf(main.from)
      const more = total === MAX_MATCHES ? '+' : ''
      text = index < 0 ? t('find.count', { n: total, more }) : `${index + 1}/${total}${more}`
    }
    this.count.textContent = text
    this.dom.classList.toggle('md-find-none', search !== '' && !total)
  }
}

export const searchSupport: Extension = [
  search({
    top: true,
    literal: true,
    createPanel: (view) => new SearchPanel(view),
    scrollToMatch: (range) => EditorView.scrollIntoView(range, { y: 'center' })
  })
]

/** What CodeMirror tells screen readers. */
export const searchPhrases = (): Extension => EditorState.phrases.of({
  'current match': t('find.currentMatch'),
  'replaced $ matches': t('find.replacedMany'),
  'replaced match on line $': t('find.replacedOne'),
  'on line': t('find.onLine')
})

/** `previous` carries the query over from another document. */
export function openSearch(view: EditorView, replace: boolean, previous: SearchQuery | null): void {
  const wasOpen = searchPanelOpen(view.state)
  if (!wasOpen && previous && !getSearchQuery(view.state).search) {
    view.dispatch({ effects: setSearchQuery.of(previous) })
  }
  openSearchPanel(view)
  if (replace || !wasOpen) view.dispatch({ effects: showReplace.of(replace) })
}
